# activity_tracker.py — Kore_data-ex Activity Tracking  v1.0
# =========================================================
# Core logic layer.  All time calculations, session management,
# and DB interactions live here.  main.py routes delegate to
# these functions — keeping routes thin and logic testable.
#
# Functions:
#   record_login(login_id, token, ip, ua)  → UserSession
#   record_logout(token)                   → (duration_sec, duration_str)
#   heartbeat(token)                       → bool
#   get_dashboard(login_id)                → DashboardStats
#   get_history(login_id, limit)           → list[HistoryRecord]
#   get_login_activity(login_id)           → dict (UI-compatible summary)
# =========================================================

import logging
from datetime  import datetime, date
from typing    import Optional, List, Tuple

from database  import db_execute, db_fetchone, db_fetchall, get_connection
from models    import (
    UserSession, DailyActivity, DashboardStats,
    HistoryRecord, _fmt_hms, _iso
)

logger = logging.getLogger(__name__)


# ─── Session open ─────────────────────────────────────────────────────────────

def record_login(
    login_id:   str,
    token:      str,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
) -> UserSession:
    """
    Called when a user logs in.
    1. Inserts a row in user_sessions (is_active=1).
    2. Upserts daily_activity for today:
       - first_login_at set only if this is the first login today
       - login_count incremented every time
    Returns the newly created UserSession.
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        # Close any stale open sessions for this user (safety guard)
        _close_stale_sessions(login_id, cur)

        # Insert new session
        now = datetime.now()
        cur.execute(
            "INSERT INTO user_sessions "
            "(login_id, session_token, login_at, ip_address, user_agent) "
            "VALUES (%s, %s, %s, %s, %s)",
            (login_id, token, now, ip_address, user_agent),
        )
        session_id = cur.lastrowid

        # Upsert daily_activity
        today = date.today()
        cur.execute(
            """
            INSERT INTO daily_activity
                (login_id, activity_date, first_login_at, last_seen_at, login_count)
            VALUES
                (%s, %s, %s, %s, 1)
            ON DUPLICATE KEY UPDATE
                last_seen_at = VALUES(last_seen_at),
                login_count  = login_count + 1
            """,
            (login_id, today, now, now),
        )

        logger.info("[Activity] login recorded — user=%s token=%s...", login_id, token[:8])

        return UserSession(
            id            = session_id,
            login_id      = login_id,
            session_token = token,
            login_at      = now,
            logout_at     = None,
            duration_sec  = None,
            ip_address    = ip_address,
            user_agent    = user_agent,
            is_active     = True,
            created_at    = now,
        )
    finally:
        cur.close()
        conn.close()


def _close_stale_sessions(login_id: str, cursor) -> int:
    """
    Mark any previously open sessions as closed (duration=0).
    This handles the case where the server restarted or the user
    never explicitly logged out from a previous browser tab.
    Returns number of rows closed.
    """
    cursor.execute(
        "UPDATE user_sessions "
        "SET    is_active = 0, logout_at = NOW(), duration_sec = 0 "
        "WHERE  login_id = %s AND is_active = 1",
        (login_id,),
    )
    stale = cursor.rowcount
    if stale:
        logger.warning("[Activity] closed %d stale session(s) for user=%s", stale, login_id)
    return stale


# ─── Session close ────────────────────────────────────────────────────────────

def record_logout(token: str) -> Tuple[int, str]:
    """
    Called when a user logs out.
    1. Closes the session row.
    2. Adds the session duration to today's daily_activity.total_active_sec.
    Returns (duration_sec, formatted_string).
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        session = _fetch_active_session(token, cur)
        if session is None:
            logger.warning("[Activity] logout for unknown/closed token=%s...", token[:8])
            return 0, "00:00:00"

        now      = datetime.now()
        dur_sec  = int((now - session["login_at"]).total_seconds())
        today    = date.today()

        # Close session
        cur.execute(
            "UPDATE user_sessions "
            "SET    logout_at = %s, duration_sec = %s, is_active = 0 "
            "WHERE  session_token = %s",
            (now, dur_sec, token),
        )

        # Update daily activity
        cur.execute(
            """
            INSERT INTO daily_activity
                (login_id, activity_date, first_login_at, last_seen_at,
                 total_active_sec, logout_count)
            VALUES
                (%s, %s, %s, %s, %s, 1)
            ON DUPLICATE KEY UPDATE
                last_seen_at     = VALUES(last_seen_at),
                total_active_sec = total_active_sec + VALUES(total_active_sec),
                logout_count     = logout_count + 1
            """,
            (session["login_id"], today, session["login_at"], now, dur_sec),
        )

        logger.info(
            "[Activity] logout recorded — user=%s duration=%ss",
            session["login_id"], dur_sec,
        )
        return dur_sec, _fmt_hms(dur_sec)

    finally:
        cur.close()
        conn.close()


# ─── Heartbeat ────────────────────────────────────────────────────────────────

def heartbeat(token: str) -> bool:
    """
    Called by the frontend every 60 s while the user is active.
    Updates last_seen_at in daily_activity so we know the user is still online
    even if they never explicitly log out.
    Returns True if the session was found and updated.
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        session = _fetch_active_session(token, cur)
        if session is None:
            return False

        today = date.today()
        cur.execute(
            "UPDATE daily_activity SET last_seen_at = NOW() "
            "WHERE login_id = %s AND activity_date = %s",
            (session["login_id"], today),
        )
        return True
    finally:
        cur.close()
        conn.close()


# ─── Dashboard stats ──────────────────────────────────────────────────────────

def get_dashboard(login_id: str) -> DashboardStats:
    """
    Returns all numbers needed for the dashboard panel.
    Uses pure SQL for all calculations — no Python arithmetic on dates.
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        today = date.today()

        # First-ever login
        cur.execute(
            "SELECT MIN(login_at) AS first_ever FROM user_sessions WHERE login_id = %s",
            (login_id,),
        )
        row = cur.fetchone()
        first_ever_login: Optional[datetime] = row["first_ever"] if row else None

        # Last access
        cur.execute(
            "SELECT COALESCE(MAX(logout_at), MAX(login_at)) AS last_access "
            "FROM user_sessions WHERE login_id = %s",
            (login_id,),
        )
        row = cur.fetchone()
        last_access: Optional[datetime] = row["last_access"] if row else None

        # Today's daily aggregation
        cur.execute(
            "SELECT first_login_at, total_active_sec "
            "FROM daily_activity "
            "WHERE login_id = %s AND activity_date = %s",
            (login_id, today),
        )
        da_row = cur.fetchone()
        today_first_login = da_row["first_login_at"]    if da_row else None
        today_active_sec  = da_row["total_active_sec"]  if da_row else 0

        # Active session (if still logged in)
        cur.execute(
            "SELECT login_at FROM user_sessions "
            "WHERE login_id = %s AND is_active = 1 "
            "ORDER BY login_at DESC LIMIT 1",
            (login_id,),
        )
        active_row = cur.fetchone()
        current_session_sec  = 0
        is_active            = False
        if active_row:
            is_active           = True
            current_session_sec = int(
                (datetime.now() - active_row["login_at"]).total_seconds()
            )

        # Total lifetime (sum all days)
        cur.execute(
            "SELECT COALESCE(SUM(total_active_sec), 0) AS total "
            "FROM daily_activity WHERE login_id = %s",
            (login_id,),
        )
        row = cur.fetchone()
        total_lifetime_sec = int(row["total"] or 0) + current_session_sec

        return DashboardStats(
            first_ever_login    = first_ever_login,
            last_access         = last_access,
            today_first_login   = today_first_login,
            today_active_sec    = today_active_sec + current_session_sec,
            current_session_sec = current_session_sec,
            is_active           = is_active,
            total_lifetime_sec  = total_lifetime_sec,
        )
    finally:
        cur.close()
        conn.close()


# ─── History ─────────────────────────────────────────────────────────────────

def get_history(login_id: str, limit: int = 30) -> List[HistoryRecord]:
    """
    Returns day-wise history records, newest first.
    Uses a window function for running cumulative total.
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(
            """
            SELECT
                activity_date,
                first_login_at,
                last_seen_at,
                total_active_sec,
                login_count,
                logout_count,
                SUM(total_active_sec) OVER (
                    PARTITION BY login_id
                    ORDER BY activity_date
                    ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
                ) AS cumulative_active_sec
            FROM   daily_activity
            WHERE  login_id = %s
            ORDER  BY activity_date DESC
            LIMIT  %s
            """,
            (login_id, limit),
        )
        rows = cur.fetchall()
        return [
            HistoryRecord(
                activity_date         = r["activity_date"],
                first_login_at        = r["first_login_at"],
                last_seen_at          = r["last_seen_at"],
                total_active_sec      = r["total_active_sec"],
                login_count           = r["login_count"],
                logout_count          = r["logout_count"],
                cumulative_active_sec = r["cumulative_active_sec"] or 0,
            )
            for r in rows
        ]
    finally:
        cur.close()
        conn.close()


# ─── Full login activity summary (UI format) ──────────────────────────────────

def get_login_activity(login_id: str) -> dict:
    """
    Returns a UI-compatible dict matching the required format:

        Login Activity
        First Access: Friday, 18 July 2025, 9:55 PM
        Last Access:  Friday, 20 March 2026, 5:42 PM
        -----------------------------------------------
        Date | Session | Today Spend | Login/Logout | Total Spend | History
    """
    stats   = get_dashboard(login_id)
    history = get_history(login_id, limit=60)

    return {
        "title":        "Login Activity",
        "first_access": {
            "raw":     _iso(stats.first_ever_login),
            "display": stats.first_access_display,
        },
        "last_access": {
            "raw":     _iso(stats.last_access),
            "display": stats.last_access_display,
        },
        "table_columns": [
            "Date", "Session Start", "Today Spend",
            "Logins / Logouts", "Total Spend"
        ],
        "table": [r.to_dict() for r in history],
    }


# ─── Internal helpers ─────────────────────────────────────────────────────────

def _fetch_active_session(token: str, cursor) -> Optional[dict]:
    cursor.execute(
        "SELECT id, login_id, login_at "
        "FROM user_sessions "
        "WHERE session_token = %s AND is_active = 1 "
        "LIMIT 1",
        (token,),
    )
    return cursor.fetchone()
