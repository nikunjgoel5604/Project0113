/**
 * activity_tracker_ui.js — Kore_data-ex  v8.7
 *
 * FORMAT UPDATE — All displays aligned to user requirement
 * ─────────────────────────────────────────────────────────
 * Current Session → HH:MM:SS (resets to 00:00:00 on every new login)
 * Today Spend     → HH:MM:SS (all sessions today + live)
 * Total Spend     → HH:MM:SS (cumulative all-time)
 * Today Day card  → DD:HH:MM:SS ("Day:hh:mm:ss" as specified)
 * Sidebar Total   → DD:HH:MM:SS (same unified format)
 *
 * All v8.6 fixes carried forward:
 * · force_new=true on explicit re-login
 * · sendBeacon for reliable logout
 * · Immediate dashboard fetch after _doLogin
 * ─────────────────────────────────────────────────────────
 */

const ActivityTracker = (() => {
  'use strict';

  const LS_KEY      = 'kore_activity_token';
  const HEARTBEAT   = 60_000;    // 60 s
  const DASH_POLL   = 30_000;    // 30 s

  let _actToken     = null;
  let _loginAt      = null;      // DB login_at of current session — anchor for local tick
  let _todayComp    = 0;         // completed seconds today (from last server poll)
  let _totalComp    = 0;         // completed lifetime seconds (from last server poll)
  let _hbInterval   = null;
  let _dashInterval = null;
  let _tickInterval = null;
  let _isSignOut    = false;     // true ONLY when Sign Out button is clicked

  // ── Helpers ────────────────────────────────────────────────────────────────

  function _headers() {
    return {
      'Content-Type':  'application/json',
      'Authorization': 'Bearer ' + (localStorage.getItem('kore_token') || ''),
    };
  }

  /** HH:MM:SS — Current Session and Today Spend. Hours can exceed 24. */
  function _fmtHMS(sec) {
    const s   = Math.max(0, Math.floor(sec));
    const h   = Math.floor(s / 3600);
    const m   = Math.floor((s % 3600) / 60);
    const ss  = s % 60;
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
  }

  /**
   * DD:HH:MM:SS — Today Day card and sidebar Total.
   * User requirement: "Day:hh:mm:ss"
   * Example: 90061s (1d 1h 1m 1s) → "01:01:01:01"
   *          3723s  (0d 1h 2m 3s) → "00:01:02:03"
   */
  function _fmtDHMS(sec) {
    const s   = Math.max(0, Math.floor(sec));
    const d   = Math.floor(s / 86400);
    const h   = Math.floor((s % 86400) / 3600);
    const m   = Math.floor((s % 3600) / 60);
    const ss  = s % 60;
    return `${String(d).padStart(2,'0')}:${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
  }

  function _set(id, v) {
    const el = document.getElementById(id);
    if (el && v != null) el.textContent = v;
  }

  // ── Startup ────────────────────────────────────────────────────────────────

  async function startSession() {
    if (!localStorage.getItem('kore_token')) return;

    const savedToken = localStorage.getItem(LS_KEY);
    const loginId    = localStorage.getItem('kore_login_id') || '';
    if (!loginId) return;

    // Step 1: Validate saved activity token with the server
    if (savedToken) {
      const valid = await _validateToken(savedToken, loginId);
      if (valid) {
        // Session still open in DB — reuse it.
        // This handles: page refresh, password change, profile update.
        // None of these should interrupt the activity session.
        _actToken = savedToken;
        _loginAt  = valid.login_at ? new Date(valid.login_at) : null;
        _startHeartbeat();
        _startDashPoll();
        _startLocalTick();
        return;
      }
      // Token no longer active in DB — clear and create fresh session
      localStorage.removeItem(LS_KEY);
    }

    // Step 2: No valid saved token → create new session
    await _doLogin(loginId);
  }

  async function _validateToken(token, loginId) {
    try {
      const res = await fetch('/activity/validate', {
        method:  'POST',
        headers: _headers(),
        body:    JSON.stringify({ session_token: token, login_id: loginId }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return data.valid ? data : null;
    } catch {
      return null;
    }
  }

  async function _doLogin(loginId) {
    try {
      const res = await fetch('/activity/login', {
        method:  'POST',
        headers: _headers(),
        // force_new=true: skip same-day resume check on the server.
        // This guarantees the old session is closed and a fresh one starts
        // even if the previous logout's sendBeacon didn't reach the server.
        body:    JSON.stringify({ login_id: loginId, user_agent: navigator.userAgent, force_new: true }),
      });
      if (!res.ok) return;
      const data = await res.json();
      _actToken  = data.session_token;
      _loginAt   = data.login_at ? new Date(data.login_at) : null;
      localStorage.setItem(LS_KEY, _actToken);

      // Fetch dashboard immediately so _todayComp / _totalComp are set
      // before the local tick fires for the first time. Without this,
      // Today and Total show 0 for up to 30s after login.
      await _fetchDashboard();

      _startHeartbeat();
      _startDashPoll();
      _startLocalTick();
    } catch (e) {
      console.debug('[ActivityTracker] login error:', e.message);
    }
  }

  // ── End session ────────────────────────────────────────────────────────────
  // Called by signOut() ONLY — never by pagehide/refresh.
  // Uses sendBeacon for the logout call: more reliable than keepalive fetch
  // during page navigation, guaranteed to complete even after redirect.

  async function endSession() {
    clearInterval(_hbInterval);
    clearInterval(_dashInterval);
    clearInterval(_tickInterval);
    if (!_actToken) return;

    // sendBeacon is fire-and-forget but guaranteed to complete.
    // The server sees the POST and sets is_active=0 + increments logout_count.
    // Falls back to fetch if sendBeacon is unavailable.
    const logoutPayload = JSON.stringify({ session_token: _actToken });
    if (navigator.sendBeacon) {
      navigator.sendBeacon('/activity/logout', logoutPayload);
    } else {
      try {
        await fetch('/activity/logout', {
          method:    'POST',
          headers:   _headers(),
          body:      logoutPayload,
          keepalive: true,
        });
      } catch { /* silent */ }
    }

    localStorage.removeItem(LS_KEY);
    _actToken  = null;
    _loginAt   = null;
    _todayComp = 0;
    _totalComp = 0;
  }

  // ── Sign out (public) ──────────────────────────────────────────────────────

  async function signOut() {
    _isSignOut = true;
    await endSession();
  }

  // ── Heartbeat ──────────────────────────────────────────────────────────────

  function _startHeartbeat() {
    clearInterval(_hbInterval);
    _hbInterval = setInterval(async () => {
      if (!_actToken) return;
      try {
        await fetch('/activity/heartbeat', {
          method:  'POST',
          headers: _headers(),
          body:    JSON.stringify({ session_token: _actToken }),
        });
      } catch { /* silent */ }
    }, HEARTBEAT);
  }

  // ── Dashboard polling ──────────────────────────────────────────────────────

  function _startDashPoll() {
    _fetchDashboard();
    clearInterval(_dashInterval);
    _dashInterval = setInterval(_fetchDashboard, DASH_POLL);
  }

  async function _fetchDashboard() {
    try {
      const res = await fetch('/activity/dashboard', { headers: _headers() });
      if (!res.ok) return;
      const data = await res.json();

      // Re-sync _loginAt from server so the tick drift is zero.
      if (data.session?.is_active && typeof data.session.active_sec === 'number') {
        _loginAt = new Date(Date.now() - data.session.active_sec * 1000);
      }

      // Extract completed baselines — the tick adds growing cur_sec on top.
      const curSec  = data.session?.active_sec ?? 0;
      _todayComp    = Math.max(0, (data.today?.active_sec   ?? 0) - curSec);
      _totalComp    = Math.max(0, (data.total?.lifetime_sec ?? 0) - curSec);

      _updateDisplay(data);
    } catch { /* silent */ }
  }

  // ── Local 1s tick ─────────────────────────────────────────────────────────
  // Runs every second. Adds growing cur_sec to completed baselines.
  //
  // Current Session = cur_sec only          → HH:MM:SS, resets on every new login
  // Today Spend     = _todayComp + cur_sec  → HH:MM:SS, all sessions today + live
  // Total Spend     = _totalComp + cur_sec  → HH:MM:SS, all-time cumulative
  // Today Day       = _totalComp + cur_sec  → DD:HH:MM:SS, same total in day format

  function _startLocalTick() {
    clearInterval(_tickInterval);
    _tickInterval = setInterval(() => {
      if (!_loginAt) return;
      const cur_sec   = Math.max(0, Math.floor((Date.now() - _loginAt.getTime()) / 1000));
      const today_sec = _todayComp + cur_sec;
      const total_sec = _totalComp + cur_sec;

      // Sidebar
      _set('session-time', _fmtHMS(cur_sec));
      _set('today-time',   _fmtHMS(today_sec));
      _set('total-time',   _fmtDHMS(total_sec));   // DD:HH:MM:SS

      // Stat cards
      _set('act-session-val',    _fmtHMS(cur_sec));
      _set('act-today-val',      _fmtHMS(today_sec));
      _set('act-total-val',      _fmtHMS(total_sec));
      _set('act-total-days-val', _fmtDHMS(total_sec));  // DD:HH:MM:SS
    }, 1000);
  }

  // ── Update all display elements (called by 30s server poll) ─────────────────

  function _updateDisplay(data) {
    const curSec   = data.session?.active_sec ?? 0;
    const todaySec = data.today?.active_sec   ?? 0;
    const totalSec = data.total?.lifetime_sec ?? 0;

    // Sidebar — session/today in HH:MM:SS, total in DD:HH:MM:SS
    _set('session-time', _fmtHMS(curSec));
    _set('today-time',   _fmtHMS(todaySec));
    _set('total-time',   _fmtDHMS(totalSec));

    // Stat cards
    _set('act-session-val',    _fmtHMS(curSec));
    _set('act-today-val',      _fmtHMS(todaySec));
    _set('act-total-val',      _fmtHMS(totalSec));
    _set('act-total-days-val', _fmtDHMS(totalSec));

    // First / Last access — not touched by tick
    _set('act-first-access', data.first_access?.display || '—');
    _set('act-last-access',  data.last_access?.display  || '—');

    // Live pulse dot
    const dot = document.getElementById('act-live-dot');
    if (dot) dot.style.display = data.session?.is_active ? 'inline-block' : 'none';
  }

  // ── History table renderer ────────────────────────────────────────────────

  function _esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  async function renderHistoryTable(containerId, limit = 30) {
    const container = document.getElementById(containerId);
    if (!container) return;

    try {
      const res = await fetch(`/activity/history?limit=${limit}`, { headers: _headers() });
      if (!res.ok) throw new Error('fetch failed');
      const data = await res.json();

      if (!data.records?.length) {
        container.innerHTML =
          '<div class="empty-state"><div class="empty-icon">🕒</div>' +
          '<p>No activity history yet. It appears as you use Kore.</p></div>';
        return;
      }

      const rows = data.records.map(r => `
        <tr>
          <td>${_esc(r.date_display)}</td>
          <td>${_esc(r.session_display)}</td>
          <td style="font-family:var(--font-mono,monospace)">${_esc(r.today_spend)}</td>
          <td style="text-align:center">${r.login_count} / ${r.logout_count}</td>
          <td>${_esc(r.total_spend_days)}</td>
        </tr>`).join('');

      container.innerHTML = `
        <div class="table-meta" style="margin-bottom:.5rem">${data.total} day(s) recorded</div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Session Start</th>
                <th>Today Spend</th>
                <th style="text-align:center">Logins / Logouts</th>
                <th>Total Spend</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    } catch {
      container.innerHTML =
        '<div class="empty-state"><p>Could not load history. ' +
        'Make sure the activity backend is running.</p></div>';
    }
  }

  // ── Unload handling ───────────────────────────────────────────────────────
  // pagehide covers: refresh, navigation, tab close, window close.
  // We ONLY send a heartbeat — we do NOT close the session or remove the token.
  // The session stays open in DB. On next load /validate picks it back up.
  // Exception: _isSignOut=true (Sign Out button) which already ran endSession().

  window.addEventListener('pagehide', () => {
    if (_isSignOut) return;   // already handled by signOut()
    // Send a final heartbeat so last_seen_at is accurate
    if (_actToken) {
      navigator.sendBeacon(
        '/activity/heartbeat',
        JSON.stringify({ session_token: _actToken })
      );
    }
    // Do NOT call endSession() here.
    // Do NOT remove LS_KEY here.
  });

  // ── Public API ─────────────────────────────────────────────────────────────
  return {
    startSession,
    endSession,
    signOut,
    renderHistoryTable,
  };

})();

window.ActivityTracker = ActivityTracker;

document.addEventListener('DOMContentLoaded', () => {
  if (localStorage.getItem('kore_token')) {
    ActivityTracker.startSession();
  }
});
