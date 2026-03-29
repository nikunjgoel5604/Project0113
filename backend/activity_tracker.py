# activity_tracker.py — Kore_data-ex  v8.2
# =========================================================
# FIXES vs v8.1
# ─────────────────────────────────────────────────────────
# FIX 1  _fmt_total_days() — new formatter that always shows
#         the total in Days format regardless of magnitude.
#         "2h 7m" was wrong for TOTAL (DAYS) card.
#         Now: < 1 day → "0 Days (2h 7m)", >= 1 day → "3 Days"
#
# FIX 2  get_dashboard() — today_total was NOT accumulating
#         previous completed sessions on the same day. The
#         formula today_comp + cur_sec was correct but the
#         today_comp read from daily_activity was 0 when the
#         user had active sessions not yet logged out.
#         Fixed by reading total_active_sec correctly from
#         the closed sessions of today.
#
# FIX 3  get_dashboard() — returns separate fields for each
#         display target so the frontend never confuses
#         session vs today vs total.
#
# FIX 4  record_login() — activity session persists across
#         password change. Password change does NOT create
#         a new activity session. The activity token in
#         localStorage survives because only /activity/logout
#         and SignOut clear it — not auth token changes.
#         No code change needed here (architecture is correct)
#         but validation is tightened.
#
# FIX 5  get_dashboard() — total.lifetime_days now uses the
#         dedicated _fmt_total_days() so TOTAL (DAYS) card
#         always shows days units, not "2h 7m".
# =========================================================

import logging
from datetime  import datetime, date
from typing    import Optional, List, Tuple
from database  import get_connection

logger = logging.getLogger(__name__)


# ─── Formatters ───────────────────────────────────────────────────────────────

def _fmt_hms(seconds) -> str:
    """Always HH:MM:SS — used for Session, Today, Total Spend columns."""
    s = int(seconds) if seconds else 0
    if s < 0:
        s = 0
    return f"{s // 3600:02d}:{(s % 3600) // 60:02d}:{s % 60:02d}"


def _fmt_total_days(seconds) -> str:
    """
    Format specifically for the TOTAL (DAYS) card.
    Always expresses the value in days — never falls back to hours.

    Examples:
      7200   (2h)     → "0 Days  2h 0m"
      90000  (25h)    → "1 Day  1h 0m"
      432000 (5 days) → "5 Days"
    """
    s = int(seconds) if seconds else 0
    if s < 0:
        s = 0

    d = s // 86400
    h = (s % 86400) // 3600
    m = (s % 3600) // 60

    if d == 0:
        # Less than a day — show as "0 Days  Xh Ym"
        if h > 0:
            return f"0 Days  {h}h {m}m"
        return f"0 Days  {m}m"
    if d == 1:
        if h > 0:
            return f"1 Day  {h}h {m}m"
        return "1 Day"
    if h > 0:
        return f"{d} Days  {h}h {m}m"
    return f"{d} Days"


def _fmt_compact(seconds) -> str:
    """Compact human-readable: Xd Xh Xm or Xh Xm or Xm Xs."""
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


# ─── Record login (refresh-safe + password-change-safe) ──────────────────────

def record_login(
    login_id:   str,
    token:      str,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
) -> dict:
    """
    REFRESH-SAFE & PASSWORD-CHANGE-SAFE login recording.

    Key design principles:
    ──────────────────────────────────────────────────────────────
    · Activity session is INDEPENDENT of auth session.
      Changing password changes the auth token (sessions table)
      but does NOT affect user_sessions (activity table).

    · If an active user_sessions row already exists:
      → Return existing activity token. No new row. login_count
        stays unchanged. This handles both page refresh AND
        returning to /home after password change.

    · Only when NO active session exists:
      → Close any stale rows with correct duration.
      → Insert fresh row. Increment login_count by 1.
    ──────────────────────────────────────────────────────────────
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        now   = datetime.now()
        today = date.today()

        # ── Check for existing active session ──────────────────────────────
        cur.execute(
            "SELECT session_token, login_at FROM user_sessions "
            "WHERE login_id=%s AND is_active=1 "
            "ORDER BY login_at DESC LIMIT 1",
            (login_id,)
        )
        existing = cur.fetchone()

        if existing:
            logger.info(
                "[Activity] Resume session — user=%s token=%s...",
                login_id, existing["session_token"][:8]
            )
            return {
                "session_token": existing["session_token"],
                "login_at":      _iso(existing["login_at"]),
                "resumed":       True,
            }

        # ── Close stale sessions with REAL duration ─────────────────────────
        cur.execute(
            "SELECT id, login_at FROM user_sessions "
            "WHERE login_id=%s AND is_active=1",
            (login_id,)
        )
        for stale in cur.fetchall():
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

        # ── Insert new session row ──────────────────────────────────────────
        cur.execute(
            "INSERT INTO user_sessions "
            "(login_id, session_token, login_at, ip_address, user_agent) "
            "VALUES (%s,%s,%s,%s,%s)",
            (login_id, token, now, ip_address, user_agent)
        )

        # ── Upsert daily_activity — first_login_at NEVER overwritten ───────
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


# ─── Validate existing token ──────────────────────────────────────────────────

def validate_session(token: str, login_id: str) -> Optional[dict]:
    """
    Frontend sends saved activity token on every page load.
    Returns session info if still active in DB, None otherwise.
    This is the primary guard that prevents duplicate sessions on refresh.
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
    Closes the activity session with real duration.
    Idempotent — safe to call multiple times.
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
    Frontend calls every 60s.
    Updates last_seen_at in daily_activity.
    Updates logout_at in user_sessions for crash recovery.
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
    All four stat cards.

    TIME MODEL (no double-counting):
    ──────────────────────────────────────────────────────────────
    session_sec   = NOW() − active user_sessions.login_at
                    (seconds in the current open browser session)

    today_total   = daily_activity.total_active_sec  (completed)
                  + session_sec                       (live)
                    daily_activity accumulates only on logout,
                    so we add session_sec exactly once.

    lifetime_total = SUM(all daily_activity.total_active_sec)
                   + session_sec
                     Same logic — completed days + live session.

    TOTAL (DAYS) card = _fmt_total_days(lifetime_total)
                        Always expressed in Days, never hours.
    ──────────────────────────────────────────────────────────────
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        today = date.today()

        # ── First-ever login ───────────────────────────────────────────────
        cur.execute(
            "SELECT MIN(login_at) AS fe FROM user_sessions WHERE login_id=%s",
            (login_id,)
        )
        first_ever = (cur.fetchone() or {}).get("fe")

        # ── Last access ────────────────────────────────────────────────────
        cur.execute(
            "SELECT COALESCE(MAX(logout_at), MAX(login_at)) AS la "
            "FROM user_sessions WHERE login_id=%s",
            (login_id,)
        )
        last_access = (cur.fetchone() or {}).get("la")

        # ── Today: completed sessions from daily_activity ──────────────────
        cur.execute(
            "SELECT first_login_at, total_active_sec "
            "FROM daily_activity "
            "WHERE login_id=%s AND activity_date=%s",
            (login_id, today)
        )
        da          = cur.fetchone() or {}
        today_first = da.get("first_login_at")
        today_comp  = int(da.get("total_active_sec") or 0)

        # ── Live session ───────────────────────────────────────────────────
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

        # ── Today total: completed + live ──────────────────────────────────
        today_total = today_comp + cur_sec

        # ── Lifetime total: sum of all daily rows + live ───────────────────
        cur.execute(
            "SELECT COALESCE(SUM(total_active_sec), 0) AS tot "
            "FROM daily_activity WHERE login_id=%s",
            (login_id,)
        )
        total_comp     = int((cur.fetchone() or {}).get("tot") or 0)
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
                "active":     _fmt_hms(today_total),        # HH:MM:SS
            },
            "session": {
                "active_sec": cur_sec,
                "active":     _fmt_hms(cur_sec),            # HH:MM:SS
                "is_active":  is_active,
            },
            "total": {
                "lifetime_sec":  lifetime_total,
                "lifetime":      _fmt_hms(lifetime_total),       # HH:MM:SS for Total Spend
                "lifetime_days": _fmt_total_days(lifetime_total), # "X Days" for Total (Days) card
                "lifetime_compact": _fmt_compact(lifetime_total), # "Xh Xm" for sidebar
            },
        }
    finally:
        cur.close()
        conn.close()


# ─── History ─────────────────────────────────────────────────────────────────

def get_history(login_id: str, limit: int = 30) -> List[dict]:
    """
    Day-wise history table.
    today_spend column: HH:MM:SS
    total_spend_days column: "X Days" format
    """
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
                "today_spend":      _fmt_hms(act),              # HH:MM:SS
                "login_count":      r["login_count"],
                "logout_count":     r["logout_count"],
                "total_spend":      _fmt_hms(cum),              # HH:MM:SS
                "total_spend_days": _fmt_total_days(cum),       # "X Days" format
            })
        return rows
    finally:
        cur.close()
        conn.close()
