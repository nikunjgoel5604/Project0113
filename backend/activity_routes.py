# activity_routes.py — Kore_data-ex Activity Tracking  v1.0
# =========================================================
# FastAPI router for all activity tracking endpoints.
#
# Mount in main.py:
#   from activity_routes import activity_router
#   app.include_router(activity_router)
#
# Endpoints:
#   POST /activity/login         → start tracking session
#   POST /activity/logout        → end tracking session
#   POST /activity/heartbeat     → keep-alive ping (every 60 s)
#   GET  /activity/dashboard     → full stats for dashboard panel
#   GET  /activity/history       → day-wise history table
#   GET  /activity/login-activity → UI-format summary
# =========================================================

import secrets
import logging
from datetime    import datetime
from typing      import Optional

from fastapi     import APIRouter, Header, HTTPException, Request

from schemas     import (
    ActivityLoginRequest,
    ActivityLogoutRequest,
    HeartbeatRequest,
    DashboardResponse,
    HistoryResponse,
    ActivityLoginResponse,
    ActivityLogoutResponse,
    TimePoint,
    TodayStats,
    SessionStats,
    TotalStats,
    HistoryRow,
)
from activity_tracker import (
    record_login,
    record_logout,
    heartbeat,
    get_dashboard,
    get_history,
    get_login_activity,
)

logger = logging.getLogger(__name__)

activity_router = APIRouter(prefix="/activity", tags=["Activity Tracking"])


# ── Helper — get user from main.py session token ─────────────────────────────
# We reuse the existing sessions table so activity tracking slots into
# the existing auth system without requiring a separate login.

def _get_login_id_from_token(token: str) -> str:
    """Resolve Bearer token → login_id using existing sessions table."""
    from database import db_fetchone
    row = db_fetchone(
        "SELECT login_id FROM sessions WHERE token = %s AND expires_at > NOW()",
        (token,),
    )
    if not row:
        raise HTTPException(status_code=401, detail="Token invalid or expired.")
    return row["login_id"]


def _require_auth(authorization: Optional[str]) -> str:
    """Extract and validate Bearer token, return login_id."""
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authorization header required.")
    return _get_login_id_from_token(authorization[7:])


# ── Routes ────────────────────────────────────────────────────────────────────

@activity_router.post("/login", response_model=ActivityLoginResponse)
def activity_login(
    body:          ActivityLoginRequest,
    request:       Request,
    authorization: Optional[str] = Header(None),
):
    """
    Record a login event in user_sessions and daily_activity.
    Call this AFTER the main /auth/verify-otp or /auth/password-login succeeds.

    The activity token is separate from the auth token — it tracks
    the physical browser session (tab open → tab close), not authentication.
    """
    # Use auth token to identify user (or accept login_id directly for internal calls)
    login_id = body.login_id
    if authorization and authorization.startswith("Bearer "):
        try:
            login_id = _get_login_id_from_token(authorization[7:])
        except HTTPException:
            pass  # fall back to body.login_id

    activity_token = secrets.token_hex(32)
    ip  = body.ip_address or request.client.host if request.client else None
    ua  = body.user_agent or request.headers.get("user-agent")

    session = record_login(login_id, activity_token, ip, ua)

    logger.info("[Activity Route] /login — user=%s", login_id)
    return ActivityLoginResponse(
        ok            = True,
        session_token = activity_token,
        login_at      = session.login_at.isoformat(),
    )


@activity_router.post("/logout", response_model=ActivityLogoutResponse)
def activity_logout(body: ActivityLogoutRequest):
    """
    Record a logout event.  Closes the session and adds duration
    to today's daily_activity.total_active_sec.
    """
    dur_sec, dur_str = record_logout(body.session_token)
    logger.info("[Activity Route] /logout — duration=%ss", dur_sec)
    return ActivityLogoutResponse(
        ok           = True,
        duration_sec = dur_sec,
        duration     = dur_str,
    )


@activity_router.post("/heartbeat")
def activity_heartbeat(body: HeartbeatRequest):
    """
    Keep-alive ping.  Frontend sends this every 60 s.
    Updates last_seen_at so we know the user is still active
    even if they never explicitly log out (e.g. close the tab).
    """
    ok = heartbeat(body.session_token)
    return {"ok": ok, "ts": datetime.now().isoformat()}


@activity_router.get("/dashboard")
def activity_dashboard(authorization: Optional[str] = Header(None)):
    """
    Return all stats needed for the dashboard sidebar:
    - First access (ever)
    - Last access
    - Today's first login
    - Today's active time
    - Current session time
    - Total lifetime time (hours + days format)
    """
    login_id = _require_auth(authorization)
    stats    = get_dashboard(login_id)

    return {
        "login_id":     login_id,
        "current_time": datetime.now().isoformat(),
        **stats.to_dict(),
    }


@activity_router.get("/history")
def activity_history(
    limit:         int            = 30,
    authorization: Optional[str] = Header(None),
):
    """
    Return day-wise history records, newest first.

    Response format:
    {
      "login_id": "KD123456",
      "total": 14,
      "records": [
        {
          "date":          "2026-03-20",
          "date_display":  "Thu, 20 Mar 2026",
          "session_start": "2026-03-20T09:55:00",
          "session_display": "09:55 AM",
          "last_seen":     "2026-03-20T17:42:00",
          "today_spend":   "07:47:00",
          "login_count":   3,
          "logout_count":  3,
          "total_spend":   "42:10:00",
          "total_spend_days": "1d 18h 10m"
        }, ...
      ]
    }
    """
    login_id = _require_auth(authorization)
    records  = get_history(login_id, limit=min(limit, 365))

    return {
        "login_id": login_id,
        "total":    len(records),
        "records":  [r.to_dict() for r in records],
    }


@activity_router.get("/login-activity")
def login_activity_summary(authorization: Optional[str] = Header(None)):
    """
    Returns the full structured summary matching the required UI format:

        Login Activity
        First Access: Friday, 18 July 2025, 9:55 PM
        Last Access:  Friday, 20 March 2026, 5:42 PM
        ------------------------------------------------
        Date | Session Start | Today Spend | Logins/Logouts | Total Spend
    """
    login_id = _require_auth(authorization)
    return get_login_activity(login_id)
