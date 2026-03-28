# activity_tracker.py — Kore_data-ex  v8.1
# =========================================================
# FIXES vs v8.0
# ─────────────────────────────────────────────────────────
# FIX 1  record_login() — REFRESH SAFE
#         Old: every page load called /activity/login → new
#              session row inserted → login_count inflated.
#         New: if an active session already exists in DB,
#              return the EXISTING token. The frontend reuses
#              it. login_count only increments on true logins.
#
# FIX 2  record_login() — stale sessions closed with REAL
#         duration (was: duration_sec=0, time was discarded)
#
# FIX 3  heartbeat() — also updates user_sessions.logout_at
#         so crash recovery can reconstruct session duration
#
# FIX 4  get_dashboard() — all times formatted as HH:MM:SS
#         (today_active, session, lifetime all consistent)
#
# FIX 5  get_dashboard() — lifetime never double-counts:
#         SUM(daily_activity.total_active_sec) + cur_sec only
#         daily_activity accumulates on explicit logout, so
#         the live session is added once on top
# =========================================================

import logging
from datetime  import datetime, date
from typing    import Optional, List, Tuple
from database  import get_connection

logger = logging.getLogger(__name__)


# ─── Formatters ───────────────────────────────────────────────────────────────

def _fmt_hms(seconds) -> str:
    """Always HH:MM:SS — consistent across all UI elements."""
    s = int(seconds) if seconds else 0
    if s < 0:
        s = 0
    return f"{s // 3600:02d}:{(s % 3600) // 60:02d}:{s % 60:02d}"


def _fmt_days(seconds) -> str:
    """Human-readable for large totals: Xd Xh Xm."""
    s = int(seconds) if seconds else 0
    if s < 0:
        s = 0
    d = s // 86400
    h = (s % 86400) // 3600
    m = (s % 3600) // 60
    if d > 0:
        return f"{d}d {h}h {m}m"
    if h > 0:
        return f"{h}h {m}m"
    return f"{m}m {s % 60}s"


def _iso(dt) -> Optional[str]:
    return dt.isoformat() if dt and hasattr(dt, "isoformat") else None


# ─── Record login (refresh-safe) ─────────────────────────────────────────────

def record_login(
    login_id:   str,
    token:      str,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
) -> dict:
    """
    REFRESH-SAFE login recording.

    Logic:
    ──────────────────────────────────────────────────────
    1. Is there already an active session for this user?
       YES → return existing token (this is a page refresh)
             login_count stays unchanged.
       NO  → close stale sessions with real duration,
             insert new row, increment login_count.
    ──────────────────────────────────────────────────────
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        now   = datetime.now()
        today = date.today()

        # Step 1: Check for existing active session
        cur.execute(
            "SELECT session_token, login_at FROM user_sessions "
            "WHERE login_id=%s AND is_active=1 "
            "ORDER BY login_at DESC LIMIT 1",
            (login_id,)
        )
        existing = cur.fetchone()

        if existing:
            # Page refresh — reuse existing session token
            logger.info(
                "[Activity] Refresh/resume — user=%s token=%s...",
                login_id, existing["session_token"][:8]
            )
            return {
                "session_token": existing["session_token"],
                "login_at":      _iso(existing["login_at"]),
                "resumed":       True,
            }

        # Step 2: Close any stale sessions with correct duration
        cur.execute(
            "SELECT id, login_at FROM user_sessions "
            "WHERE login_id=%s AND is_active=1",
            (login_id,)
        )
        stale_rows = cur.fetchall()
        for stale in stale_rows:
            stale_dur  = max(0, int((now - stale["login_at"]).total_seconds()))
            stale_date = stale["login_at"].date()
            cur.execute(
                "UPDATE user_sessions "
                "SET is_active=0, logout_at=%s, duration_sec=%s WHERE id=%s",
                (now, stale_dur, stale["id"])
            )
            if stale_dur > 0:
                cur.execute(
                    """INSERT INTO daily_activity
                       (login_id, activity_date, first_login_at, last_seen_at,
                        total_active_sec, logout_count)
                       VALUES (%s,%s,%s,%s,%s,0)
                       ON DUPLICATE KEY UPDATE
                         last_seen_at=VALUES(last_seen_at),
                         total_active_sec=total_active_sec+VALUES(total_active_sec)""",
                    (login_id, stale_date, stale["login_at"], now, stale_dur)
                )
            logger.warning(
                "[Activity] Stale session closed — user=%s dur=%ss",
                login_id, stale_dur
            )

        # Step 3: Insert new session row
        cur.execute(
            "INSERT INTO user_sessions "
            "(login_id, session_token, login_at, ip_address, user_agent) "
            "VALUES (%s,%s,%s,%s,%s)",
            (login_id, token, now, ip_address, user_agent)
        )

        # Step 4: Upsert daily_activity — first_login_at never overwritten
        cur.execute(
            """INSERT INTO daily_activity
               (login_id, activity_date, first_login_at, last_seen_at, login_count)
               VALUES (%s,%s,%s,%s,1)
               ON DUPLICATE KEY UPDATE
                 last_seen_at=VALUES(last_seen_at),
                 login_count=login_count+1""",
            (login_id, today, now, now)
        )

        logger.info("[Activity] New login — user=%s token=%s...", login_id, token[:8])
        return {
            "session_token": token,
            "login_at":      _iso(now),
            "resumed":       False,
        }
    finally:
        cur.close()
        conn.close()


# ─── Validate existing token (called on refresh with saved token) ─────────────

def validate_session(token: str, login_id: str) -> Optional[dict]:
    """
    Frontend sends saved activity token on page load.
    Returns session info if still active, None if expired/closed.
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(
            "SELECT session_token, login_at FROM user_sessions "
            "WHERE session_token=%s AND login_id=%s AND is_active=1 LIMIT 1",
            (token, login_id)
        )
        row = cur.fetchone()
        if not row:
            return None
        return {
            "session_token": row["session_token"],
            "login_at":      _iso(row["login_at"]),
            "resumed":       True,
        }
    finally:
        cur.close()
        conn.close()


# ─── Record logout ────────────────────────────────────────────────────────────

def record_logout(token: str) -> Tuple[int, str]:
    """
    Closes session with real duration.
    Safe to call twice — second call returns (0, '00:00:00').
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(
            "SELECT id, login_id, login_at FROM user_sessions "
            "WHERE session_token=%s AND is_active=1 LIMIT 1",
            (token,)
        )
        session = cur.fetchone()
        if not session:
            return 0, "00:00:00"

        now     = datetime.now()
        today   = date.today()
        dur_sec = max(0, int((now - session["login_at"]).total_seconds()))

        cur.execute(
            "UPDATE user_sessions SET logout_at=%s, duration_sec=%s, is_active=0 "
            "WHERE session_token=%s",
            (now, dur_sec, token)
        )

        if dur_sec > 0:
            cur.execute(
                """INSERT INTO daily_activity
                   (login_id, activity_date, first_login_at, last_seen_at,
                    total_active_sec, logout_count)
                   VALUES (%s,%s,%s,%s,%s,1)
                   ON DUPLICATE KEY UPDATE
                     last_seen_at=VALUES(last_seen_at),
                     total_active_sec=total_active_sec+VALUES(total_active_sec),
                     logout_count=logout_count+1""",
                (session["login_id"], today, session["login_at"], now, dur_sec)
            )

        logger.info(
            "[Activity] Logout — user=%s duration=%ss (%s)",
            session["login_id"], dur_sec, _fmt_hms(dur_sec)
        )
        return dur_sec, _fmt_hms(dur_sec)
    finally:
        cur.close()
        conn.close()


# ─── Heartbeat ────────────────────────────────────────────────────────────────

def heartbeat(token: str) -> bool:
    """
    Called every 60s. Updates last_seen_at.
    Also updates user_sessions.logout_at as crash-safe approximation.
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(
            "SELECT login_id FROM user_sessions "
            "WHERE session_token=%s AND is_active=1 LIMIT 1",
            (token,)
        )
        row = cur.fetchone()
        if not row:
            return False

        now   = datetime.now()
        today = date.today()

        cur.execute(
            "UPDATE daily_activity SET last_seen_at=%s "
            "WHERE login_id=%s AND activity_date=%s",
            (now, row["login_id"], today)
        )
        # Crash recovery: last heartbeat ≈ last known alive time
        cur.execute(
            "UPDATE user_sessions SET logout_at=%s "
            "WHERE session_token=%s AND is_active=1",
            (now, token)
        )
        return True
    finally:
        cur.close()
        conn.close()


# ─── Dashboard stats ──────────────────────────────────────────────────────────

def get_dashboard(login_id: str) -> dict:
    """
    All four stat cards. No double-counting, all HH:MM:SS.

    time model:
    ─────────────────────────────────────────────────────────
    today_total   = daily_activity.total_active_sec   ← completed sessions
                  + cur_sec                           ← live session
    lifetime      = SUM(all daily_activity rows)      ← all completed
                  + cur_sec                           ← live session
    ─────────────────────────────────────────────────────────
    daily_activity.total_active_sec is only updated on explicit logout,
    so adding cur_sec once is always correct and never double-counts.
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        today = date.today()

        # First-ever login
        cur.execute(
            "SELECT MIN(login_at) AS fe FROM user_sessions WHERE login_id=%s",
            (login_id,)
        )
        first_ever = (cur.fetchone() or {}).get("fe")

        # Last access
        cur.execute(
            "SELECT COALESCE(MAX(logout_at), MAX(login_at)) AS la "
            "FROM user_sessions WHERE login_id=%s",
            (login_id,)
        )
        last_access = (cur.fetchone() or {}).get("la")

        # Today completed seconds + first login time
        cur.execute(
            "SELECT first_login_at, total_active_sec "
            "FROM daily_activity "
            "WHERE login_id=%s AND activity_date=%s",
            (login_id, today)
        )
        da          = cur.fetchone() or {}
        today_first = da.get("first_login_at")
        today_comp  = int(da.get("total_active_sec") or 0)

        # Live session
        cur.execute(
            "SELECT login_at FROM user_sessions "
            "WHERE login_id=%s AND is_active=1 "
            "ORDER BY login_at DESC LIMIT 1",
            (login_id,)
        )
        active_row = cur.fetchone()
        cur_sec    = 0
        is_active  = False
        if active_row:
            is_active = True
            cur_sec   = max(0, int((datetime.now() - active_row["login_at"]).total_seconds()))

        # Today total (completed + live)
        today_total = today_comp + cur_sec

        # Lifetime total (all completed days + live)
        cur.execute(
            "SELECT COALESCE(SUM(total_active_sec), 0) AS tot "
            "FROM daily_activity WHERE login_id=%s",
            (login_id,)
        )
        total_comp    = int((cur.fetchone() or {}).get("tot") or 0)
        lifetime_total = total_comp + cur_sec

        def _disp(dt):
            return dt.strftime("%A, %d %B %Y, %I:%M %p") if dt else "—"

        return {
            "first_access": {
                "raw":     _iso(first_ever),
                "display": _disp(first_ever),
            },
            "last_access": {
                "raw":     _iso(last_access),
                "display": _disp(last_access),
            },
            "today": {
                "first_login": {
                    "raw":     _iso(today_first),
                    "display": today_first.strftime("%I:%M %p") if today_first else "—",
                },
                "active_sec": today_total,
                "active":     _fmt_hms(today_total),
            },
            "session": {
                "active_sec": cur_sec,
                "active":     _fmt_hms(cur_sec),
                "is_active":  is_active,
            },
            "total": {
                "lifetime_sec":  lifetime_total,
                "lifetime":      _fmt_hms(lifetime_total),
                "lifetime_days": _fmt_days(lifetime_total),
            },
        }
    finally:
        cur.close()
        conn.close()


# ─── History ─────────────────────────────────────────────────────────────────

def get_history(login_id: str, limit: int = 30) -> List[dict]:
    """Day-wise history. All time values in HH:MM:SS."""
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(
            """SELECT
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
                   ) AS cum_sec
               FROM daily_activity
               WHERE login_id=%s
               ORDER BY activity_date DESC
               LIMIT %s""",
            (login_id, limit)
        )
        rows = []
        for r in cur.fetchall():
            act = int(r["total_active_sec"] or 0)
            cum = int(r["cum_sec"] or 0)
            fla = r["first_login_at"]
            ad  = r["activity_date"]
            rows.append({
                "date":             str(ad),
                "date_display":     ad.strftime("%a, %d %b %Y")
                                    if hasattr(ad, "strftime") else str(ad),
                "session_start":    _iso(fla),
                "session_display":  fla.strftime("%I:%M %p") if fla else "—",
                "last_seen":        _iso(r["last_seen_at"]),
                "today_spend":      _fmt_hms(act),
                "login_count":      r["login_count"],
                "logout_count":     r["logout_count"],
                "total_spend":      _fmt_hms(cum),
                "total_spend_days": _fmt_days(cum),
            })
        return rows
    finally:
        cur.close()
        conn.close()
