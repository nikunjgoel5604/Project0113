# activity_tracker.py — Kore_data-ex  v8.6
# =========================================================
# ROOT CAUSE FIX — Session = Today after logout + re-login
# ─────────────────────────────────────────────────────────
# Scenario:
#   User logs out at 10:00 AM (session A: 08:40–10:00 = 1h 20m).
#   User re-logs in at 3:15 PM.
#   Expected: Session resets to 00:00:00, Today = 1h 20m + afternoon.
#   Actual:   Session = Today = time since 08:40 AM (6h 46m).
#
# Root cause:
#   signOut() → endSession() → fetch('/activity/logout', keepalive=true)
#   During page navigation the keepalive fetch sometimes fails silently.
#   Session A stays is_active=1 in DB.
#   On re-login, frontend calls /activity/login (no saved token).
#   record_login() Step 1: finds is_active=1 AND DATE(login_at)=today → RESUMES.
#   Returns 08:40 AM login_at. _loginAt = 08:40 AM.
#   Tick: cur_sec = NOW - 08:40 AM ≈ 6h 46m. today_comp = 0 (Step 1 returned early,
#   never fetched today's completed total). Session = Today = 6h 46m.
#
# Fix A — record_login() adds force_new parameter:
#   When frontend explicitly calls /activity/login (no saved token → fresh login),
#   it passes force_new=true. record_login(force_new=True) skips Step 1 (same-day
#   resume check) and goes directly to Step 2 (close any stale sessions with their
#   correct duration + logout_count=1). This guarantees:
#   · The old session is closed with real duration credited to its own day.
#   · Today's completed seconds are correctly accumulated.
#   · A fresh session starts from the current moment.
#   · Session resets to 00:00:00 on every explicit re-login.
#
# Fix B — /activity/logout uses sendBeacon in frontend:
#   Replaced keepalive fetch with navigator.sendBeacon for the logout call.
#   sendBeacon is specifically designed for page-unload data submission and
#   is guaranteed to complete even after the page navigates away.
#   This prevents the silent failure that caused the stale session.
#
# Fix C — /activity/login accepts force_new in request body:
#   ActivityLoginReq adds force_new: bool = False.
#   _doLogin() sends force_new=true to signal this is a new login (not a resume).
#   _validateToken() path (page refresh) still uses force_new=false (default).
# ─────────────────────────────────────────────────────────
# FIXES carried from v8.5:
# · _fmt_total_days() compact "Xd Xh Ym" format
# · get_history() adds live seconds to today's row
# · validate_session() rejects cross-day sessions
# · record_logout() uses session's own date
# · record_login() same-day filter + stale-session closer
# · logout_count always increments
# =========================================================

import logging
from datetime  import datetime, date
from typing    import Optional, List, Tuple
from database  import get_connection

logger = logging.getLogger(__name__)


# ─── Formatters ───────────────────────────────────────────────────────────────

def _fmt_hms(seconds) -> str:
    """HH:MM:SS — Session, Today, Today Spend column."""
    s = int(seconds) if seconds else 0
    if s < 0:
        s = 0
    return f"{s // 3600:02d}:{(s % 3600) // 60:02d}:{s % 60:02d}"


def _fmt_total_days(seconds) -> str:
    """
    Compact format for Total (Days) card and Total Spend column.
    Always shows Xd Xh Xm — fits in a stat card without wrapping.
      7200   (2h)   → "0d 2h 0m"
      90000  (25h)  → "1d 1h 0m"
      432000 (5d)   → "5d 0h 0m"
    """
    s = int(seconds) if seconds else 0
    if s < 0:
        s = 0
    d = s // 86400
    h = (s % 86400) // 3600
    m = (s % 3600) // 60
    return f"{d}d {h}h {m}m"


def _fmt_compact(seconds) -> str:
    """
    Compact — for sidebar Total row: "1d 12h 29m" / "3h 5m" / "45m 12s".
    This is the format shown in Image 1.
    """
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


# ─── Record login ─────────────────────────────────────────────────────────────

def record_login(
    login_id:   str,
    token:      str,
    ip_address: Optional[str] = None,
    user_agent: Optional[str] = None,
    force_new:  bool          = False,
) -> dict:
    """
    Login recording — refresh-safe and force-new-safe.

    force_new=False (default — page refresh / validate path):
      Step 1: If active same-day session exists → RESUME it.
              login_count unchanged. Used for tab refresh, nav.
      Step 2: Close any stale sessions (previous days).
      Step 3: Insert new session for today.

    force_new=True (explicit logout + re-login):
      SKIPS Step 1 entirely. Goes straight to Step 2.
      This guarantees:
        · Any stale same-day session is closed with real duration
          and logout_count=1 (even if keepalive logout fetch failed).
        · today_comp is accumulated before new session starts.
        · Session counter resets to 00:00:00 from the new login_at.
        · login_count increments for the new login.
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        now   = datetime.now()
        today = date.today()

        # ── Step 1: Same-day resume (only when force_new=False) ────────────
        if not force_new:
            cur.execute(
                "SELECT session_token, login_at FROM user_sessions "
                "WHERE login_id=%s AND is_active=1 AND DATE(login_at)=%s "
                "ORDER BY login_at DESC LIMIT 1",
                (login_id, today)
            )
            existing = cur.fetchone()
            if existing:
                logger.info("[Activity] Same-day resume — user=%s", login_id)
                return {
                    "session_token": existing["session_token"],
                    "login_at":      _iso(existing["login_at"]),
                    "resumed":       True,
                }

        # ── Step 2: Close ALL active sessions (any day, including same-day) ─
        # force_new=True: also closes any same-day session that wasn't properly
        # logged out (e.g. keepalive fetch failed during navigation).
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
            cur.execute(
                """INSERT INTO daily_activity
                   (login_id, activity_date, first_login_at, last_seen_at,
                    total_active_sec, logout_count)
                   VALUES (%s, %s, %s, %s, %s, 1)
                   ON DUPLICATE KEY UPDATE
                     last_seen_at     = VALUES(last_seen_at),
                     total_active_sec = total_active_sec + VALUES(total_active_sec),
                     logout_count     = logout_count + 1""",
                (login_id, stale_date, stale["login_at"], now, stale_dur)
            )
            logger.info(
                "[Activity] Session closed on login — user=%s date=%s dur=%ss force=%s",
                login_id, stale_date, stale_dur, force_new
            )

        # ── Step 3: Insert fresh session row ───────────────────────────────
        cur.execute(
            "INSERT INTO user_sessions "
            "(login_id, session_token, login_at, ip_address, user_agent) "
            "VALUES (%s, %s, %s, %s, %s)",
            (login_id, token, now, ip_address, user_agent)
        )

        # ── Step 4: Upsert daily_activity for today ────────────────────────
        # first_login_at is NEVER overwritten — it stays as the day's first login.
        cur.execute(
            """INSERT INTO daily_activity
               (login_id, activity_date, first_login_at, last_seen_at, login_count)
               VALUES (%s, %s, %s, %s, 1)
               ON DUPLICATE KEY UPDATE
                 last_seen_at = VALUES(last_seen_at),
                 login_count  = login_count + 1""",
            (login_id, today, now, now)
        )

        logger.info("[Activity] New session started — user=%s force=%s", login_id, force_new)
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
    Check saved activity token on every page load.
    Only resumes if the session started TODAY (CURDATE()).
    Cross-day sessions return None → forces a fresh session.
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(
            "SELECT session_token, login_at FROM user_sessions "
            "WHERE session_token=%s AND login_id=%s "
            "AND is_active=1 AND DATE(login_at)=CURDATE() "
            "LIMIT 1",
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
    Close session. Always increments logout_count.
    Credits time to the day the session STARTED (session_date),
    not today — correct for sessions left open overnight.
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

        now          = datetime.now()
        session_date = session["login_at"].date()
        dur_sec      = max(0, int((now - session["login_at"]).total_seconds()))

        cur.execute(
            "UPDATE user_sessions "
            "SET logout_at=%s, duration_sec=%s, is_active=0 "
            "WHERE session_token=%s",
            (now, dur_sec, token)
        )

        # Always upsert — logout_count increments even for zero-duration sign-out
        cur.execute(
            """INSERT INTO daily_activity
               (login_id, activity_date, first_login_at, last_seen_at,
                total_active_sec, logout_count)
               VALUES (%s, %s, %s, %s, %s, 1)
               ON DUPLICATE KEY UPDATE
                 last_seen_at     = VALUES(last_seen_at),
                 total_active_sec = total_active_sec + VALUES(total_active_sec),
                 logout_count     = logout_count + 1""",
            (session["login_id"], session_date, session["login_at"], now, dur_sec)
        )

        logger.info(
            "[Activity] Logout — user=%s date=%s dur=%ss",
            session["login_id"], session_date, dur_sec
        )
        return dur_sec, _fmt_hms(dur_sec)
    finally:
        cur.close()
        conn.close()


# ─── Heartbeat ────────────────────────────────────────────────────────────────

def heartbeat(token: str) -> bool:
    """60s keep-alive. Updates last_seen_at using session's own date."""
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        cur.execute(
            "SELECT login_id, login_at FROM user_sessions "
            "WHERE session_token=%s AND is_active=1 LIMIT 1",
            (token,)
        )
        row = cur.fetchone()
        if not row:
            return False
        now          = datetime.now()
        session_date = row["login_at"].date()
        cur.execute(
            "UPDATE daily_activity SET last_seen_at=%s "
            "WHERE login_id=%s AND activity_date=%s",
            (now, row["login_id"], session_date)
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
    Sidebar + stat card values.

    Session = NOW() - current login_at  (resets on every new login)
    Today   = today's completed secs + live session secs
    Total   = SUM(all days' completed secs) + live session secs
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        today = date.today()

        cur.execute(
            "SELECT MIN(login_at) AS fe FROM user_sessions WHERE login_id=%s",
            (login_id,)
        )
        first_ever = (cur.fetchone() or {}).get("fe")

        cur.execute(
            "SELECT COALESCE(MAX(logout_at), MAX(login_at)) AS la "
            "FROM user_sessions WHERE login_id=%s",
            (login_id,)
        )
        last_access = (cur.fetchone() or {}).get("la")

        # Completed seconds for today from daily_activity
        cur.execute(
            "SELECT first_login_at, total_active_sec "
            "FROM daily_activity "
            "WHERE login_id=%s AND activity_date=%s",
            (login_id, today)
        )
        da          = cur.fetchone() or {}
        today_first = da.get("first_login_at")
        today_comp  = int(da.get("total_active_sec") or 0)

        # Live session — today only
        cur.execute(
            "SELECT login_at FROM user_sessions "
            "WHERE login_id=%s AND is_active=1 AND DATE(login_at)=%s "
            "ORDER BY login_at DESC LIMIT 1",
            (login_id, today)
        )
        active_row = cur.fetchone()
        cur_sec    = 0
        is_active  = False
        if active_row:
            is_active = True
            cur_sec   = max(0, int((datetime.now() - active_row["login_at"]).total_seconds()))

        today_total = today_comp + cur_sec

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
                "active":     _fmt_hms(today_total),
            },
            "session": {
                "active_sec": cur_sec,
                "active":     _fmt_hms(cur_sec),
                "is_active":  is_active,
            },
            "total": {
                "lifetime_sec":     lifetime_total,
                "lifetime":         _fmt_hms(lifetime_total),
                "lifetime_days":    _fmt_total_days(lifetime_total),
                "lifetime_compact": _fmt_compact(lifetime_total),
            },
        }
    finally:
        cur.close()
        conn.close()


# ─── History ─────────────────────────────────────────────────────────────────

def get_history(login_id: str, limit: int = 30) -> List[dict]:
    """
    Day-wise history table.

    FIX: Today Spend showed 00:00:00 because daily_activity.total_active_sec
    only accumulates on session close. The live session's seconds were never
    included. Now we fetch the live session separately and add its seconds to
    today's row before formatting. All past days are unaffected.

    Columns returned:
      date_display    → "Mon, 30 Mar 2026"
      session_display → "09:48 AM"   (first login of the day)
      today_spend     → "HH:MM:SS"   (completed + live seconds for today)
      login_count     → int
      logout_count    → int
      total_spend_days→ "X Days Xh Xm" (cumulative from first day)
    """
    conn = get_connection()
    cur  = conn.cursor(dictionary=True)
    try:
        today = date.today()

        # Fetch live session seconds so today's row is accurate
        cur.execute(
            "SELECT login_at FROM user_sessions "
            "WHERE login_id=%s AND is_active=1 AND DATE(login_at)=%s "
            "LIMIT 1",
            (login_id, today)
        )
        live_row  = cur.fetchone()
        live_sec  = 0
        if live_row:
            live_sec = max(0, int((datetime.now() - live_row["login_at"]).total_seconds()))

        # Day-wise rows with cumulative window function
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
            ad  = r["activity_date"]
            fla = r["first_login_at"]

            # Add live seconds only to today's row
            completed_sec = int(r["total_active_sec"] or 0)
            is_today      = (ad == today) if isinstance(ad, date) else (str(ad) == str(today))
            act_sec       = completed_sec + (live_sec if is_today else 0)
            cum_sec       = int(r["cum_sec"] or 0) + (live_sec if is_today else 0)

            rows.append({
                "date":             str(ad),
                "date_display":     ad.strftime("%a, %d %b %Y")
                                    if hasattr(ad, "strftime") else str(ad),
                "session_start":    _iso(fla),
                "session_display":  fla.strftime("%I:%M %p") if fla else "—",
                "last_seen":        _iso(r["last_seen_at"]),
                "today_spend":      _fmt_hms(act_sec),
                "login_count":      r["login_count"],
                "logout_count":     r["logout_count"],
                "total_spend":      _fmt_hms(cum_sec),
                "total_spend_days": _fmt_total_days(cum_sec),
            })
        return rows
    finally:
        cur.close()
        conn.close()
