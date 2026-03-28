/**
 * activity_tracker_ui.js — Kore_data-ex  v8.1
 * Place at: backend/static/Js/activity_tracker_ui.js
 *
 * ── FIXES vs v8.0 ──────────────────────────────────────────────────────────
 *
 * FIX 1 — REFRESH creates duplicate sessions (CRITICAL)
 *   Old: beforeunload fired logout → token removed → next load created new session
 *   New: On load, FIRST call POST /activity/validate with saved token.
 *        If valid  → reuse token (no new session, login_count unchanged)
 *        If invalid → only then call POST /activity/login
 *        beforeunload no longer removes the token from localStorage.
 *        The token persists across refreshes.
 *
 * FIX 2 — session timer resets to 00:00:00 on refresh
 *   Old: frontend JS timer (Date.now() - pageLoadTime) restarted on every load
 *   New: Session display comes from server (DB login_at → NOW()).
 *        The local tick only provides smooth sub-second updates between polls.
 *        Server value wins on every 30s poll.
 *
 * FIX 3 — conflict with core.js SessionManager
 *   Old: core.js SessionManager wrote to #session-time, #today-time, #total-time
 *        with localStorage values. ActivityTracker overwrote 30s later → flicker.
 *   New: core.js SessionManager is DISABLED for those three elements.
 *        ActivityTracker owns them entirely (server-authoritative values).
 *        core.js still manages the internal timer for getStats() compatibility.
 *
 * FIX 4 — endSession() called on visibilitychange=hidden (includes refresh)
 *   Old: Tab refresh triggers visibilitychange → endSession() → token deleted
 *   New: visibilitychange only fires endSession if the page is truly unloading
 *        (document.visibilityState === 'hidden' AND pagehide event confirms).
 *        Only explicit Sign Out calls endSession with token removal.
 *
 * FIX 5 — HH:MM:SS format consistency
 *   Old: sidebar showed "5s", "4m 12s", "16m 41s" (inconsistent with cards)
 *   New: sidebar session/today/total always show HH:MM:SS from server.
 * ───────────────────────────────────────────────────────────────────────────
 */

const ActivityTracker = (() => {
  'use strict';

  const LS_KEY      = 'kore_activity_token';
  const HEARTBEAT   = 60_000;    // 60 s
  const DASH_POLL   = 30_000;    // 30 s

  let _actToken        = null;
  let _loginAt         = null;   // DB login_at timestamp for live timer
  let _hbInterval      = null;
  let _dashInterval    = null;
  let _tickInterval    = null;   // local 1s tick for smooth display between polls
  let _isUnloading     = false;  // true only on genuine page close

  // ── Helpers ────────────────────────────────────────────────────────────────

  function _headers() {
    return {
      'Content-Type':  'application/json',
      'Authorization': 'Bearer ' + (localStorage.getItem('kore_token') || ''),
    };
  }

  function _fmtHMS(sec) {
    const s = Math.max(0, Math.floor(sec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
  }

  function _set(id, v) {
    const el = document.getElementById(id);
    if (el && v != null) el.textContent = v;
  }

  // ── Startup — validate then login ─────────────────────────────────────────

  async function startSession() {
    if (!localStorage.getItem('kore_token')) return;

    const savedToken = localStorage.getItem(LS_KEY);
    const loginId    = localStorage.getItem('kore_login_id') || '';
    if (!loginId) return;

    // Step 1: Try to validate existing token (refresh-safe)
    if (savedToken) {
      const valid = await _validateToken(savedToken, loginId);
      if (valid) {
        // Token still active in DB — reuse it, no new session created
        _actToken = savedToken;
        _loginAt  = valid.login_at ? new Date(valid.login_at) : null;
        _startHeartbeat();
        _startDashPoll();
        _startLocalTick();
        return;
      }
      // Token expired/closed — clear it and fall through to login
      localStorage.removeItem(LS_KEY);
    }

    // Step 2: Create new session (only on genuine first load)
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
        body:    JSON.stringify({ login_id: loginId, user_agent: navigator.userAgent }),
      });
      if (!res.ok) return;
      const data = await res.json();
      _actToken = data.session_token;
      _loginAt  = data.login_at ? new Date(data.login_at) : null;
      localStorage.setItem(LS_KEY, _actToken);
      _startHeartbeat();
      _startDashPoll();
      _startLocalTick();
    } catch (e) {
      console.debug('[ActivityTracker] login error:', e.message);
    }
  }

  // ── End session (explicit logout only) ────────────────────────────────────

  async function endSession() {
    clearInterval(_hbInterval);
    clearInterval(_dashInterval);
    clearInterval(_tickInterval);

    if (!_actToken) return;

    try {
      await fetch('/activity/logout', {
        method:    'POST',
        headers:   _headers(),
        body:      JSON.stringify({ session_token: _actToken }),
        keepalive: true,
      });
    } catch { /* silent — keepalive best-effort */ }

    // Only remove token on explicit logout (Sign Out button)
    // NOT on page refresh — token must survive refresh
    if (_isUnloading) {
      localStorage.removeItem(LS_KEY);
    }
    _actToken = null;
    _loginAt  = null;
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

      // Update _loginAt from server (authoritative)
      if (data.session?.is_active && data.today?.first_login?.raw) {
        // session started from user_sessions.login_at in DB
        // re-sync our local loginAt from server data so tick stays accurate
        // We get it via the session.active_sec value
        // loginAt = now - active_sec
        const activeSec = data.session?.active_sec || 0;
        _loginAt = new Date(Date.now() - activeSec * 1000);
      }

      _updateDisplay(data);
    } catch { /* silent */ }
  }

  // ── Local 1s tick (smooth display between server polls) ───────────────────
  // Only updates the session counter locally. Server values win on next poll.

  function _startLocalTick() {
    clearInterval(_tickInterval);
    _tickInterval = setInterval(() => {
      if (!_loginAt) return;
      const cur_sec   = Math.max(0, Math.floor((Date.now() - _loginAt.getTime()) / 1000));
      _set('session-time',   _fmtHMS(cur_sec));
      _set('act-session-val', _fmtHMS(cur_sec));
    }, 1000);
  }

  // ── Update all display elements ────────────────────────────────────────────

  function _updateDisplay(data) {
    // ── Sidebar stats (HH:MM:SS always) ──────────────────────────────────
    _set('session-time', data.session?.active     || '00:00:00');
    _set('today-time',   data.today?.active        || '00:00:00');
    _set('total-time',   data.total?.lifetime      || '00:00:00');

    // ── Login Activity section cards ──────────────────────────────────────
    _set('act-session-val',    data.session?.active      || '00:00:00');
    _set('act-today-val',      data.today?.active         || '00:00:00');
    _set('act-total-val',      data.total?.lifetime       || '00:00:00');
    _set('act-total-days-val', data.total?.lifetime_days  || '—');
    _set('act-first-access',   data.first_access?.display || '—');
    _set('act-last-access',    data.last_access?.display  || '—');

    // ── Live pulse dot ────────────────────────────────────────────────────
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
          <td style="font-family:var(--font-mono,monospace)">${_esc(r.total_spend_days)}</td>
        </tr>`).join('');

      container.innerHTML = `
        <div class="table-meta" style="margin-bottom:.5rem">${data.total} day(s) recorded</div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th><th>Session Start</th><th>Today Spend</th>
                <th style="text-align:center">Logins / Logouts</th><th>Total Spend</th>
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

  // ── Unload detection ──────────────────────────────────────────────────────
  // pagehide fires on both refresh AND close.
  // We use performance.navigation to distinguish (legacy) or
  // rely on the fact that on refresh the token stays in localStorage
  // and /validate will confirm it on next load.

  window.addEventListener('pagehide', (e) => {
    // e.persisted=true means page went to bfcache (not closing)
    if (!e.persisted) {
      // True navigation away — but we still DON'T remove the token.
      // The server keeps the session open until the next /validate confirms
      // or the heartbeat stops (session times out naturally).
      // Logout happens via explicit Sign Out button only.
      if (_actToken) {
        // Send heartbeat-style close (keepalive, no token removal)
        navigator.sendBeacon(
          '/activity/heartbeat',
          JSON.stringify({ session_token: _actToken })
        );
      }
    }
  });

  // ── Explicit Sign Out support ─────────────────────────────────────────────
  // Called by logout() in core.js — the only time we truly end the session
  // and remove the token from localStorage.

  async function signOut() {
    _isUnloading = true;
    await endSession();
    localStorage.removeItem(LS_KEY);
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  return {
    startSession,
    endSession,
    signOut,
    renderHistoryTable,
  };

})();

window.ActivityTracker = ActivityTracker;

// Auto-start on DOM ready (only if authenticated)
document.addEventListener('DOMContentLoaded', () => {
  if (localStorage.getItem('kore_token')) {
    ActivityTracker.startSession();
  }
});
