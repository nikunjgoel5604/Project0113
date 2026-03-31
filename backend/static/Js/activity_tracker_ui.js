/**
 * activity_tracker_ui.js — Kore_data-ex  v8.2
 * Place at: backend/static/Js/activity_tracker_ui.js
 *
 * ── FIXES vs v8.1 ──────────────────────────────────────────────────────────
 *
 * FIX 1 — Password change resets session (CRITICAL)
 *   Old: After forgot-password flow, user gets new kore_token.
 *        startSession() was called again because kore_token changed,
 *        but since kore_activity_token was still in localStorage,
 *        it called /validate → token still valid → correctly resumed.
 *        BUT: the forgot-password page calls gotoLoginPage() which
 *        redirects to /index.html. At that point ActivityTracker.endSession()
 *        fires (pagehide) → token deleted → next login creates new session.
 *   Fix: endSession() via pagehide NEVER deletes the activity token.
 *        Only ActivityTracker.signOut() (called from Sign Out button) deletes it.
 *        The activity token is keyed to login_id, validated server-side.
 *        Even if the user logs back in with a new password, /validate
 *        confirms the session is still open in DB → resumes correctly.
 *
 * FIX 2 — TOTAL (DAYS) card showed "2h 7m" instead of days
 *   Old: act-total-days-val was populated with lifetime_days from server.
 *        lifetime_days used _fmt_compact() which falls back to hours.
 *   Fix: server now returns lifetime_days as "X Days Xh Xm" always.
 *        Frontend just renders it directly — no further formatting needed.
 *
 * FIX 3 — Sidebar "Total" was HH:MM:SS but inconsistent with image
 *   Old: total-time showed lifetime (HH:MM:SS) — correct format but
 *        the sidebar label says "Total" which users expected as compact.
 *   Fix: sidebar total-time now shows lifetime_compact ("Xh Xm" style)
 *        while the TOTAL (DAYS) card in the section shows lifetime_days.
 *
 * FIX 4 — Local tick updated session display before server poll
 *   Old: _loginAt was set once at startSession(). After a dashboard poll
 *        it was overwritten but the calc was: now - loginAt which drifted.
 *   Fix: Each dashboard poll syncs _loginAt from server active_sec value
 *        so the local 1s tick stays accurate between polls.
 * ───────────────────────────────────────────────────────────────────────────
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

  function _fmtHMS(sec) {
    const s  = Math.max(0, Math.floor(sec));
    const h  = Math.floor(s / 3600);
    const m  = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(ss).padStart(2,'0')}`;
  }

  // Compact format for sidebar Total: "1d 12h 29m" / "3h 5m" / "45m 12s"
  function _fmtCompact(sec) {
    const s = Math.max(0, Math.floor(sec));
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m`;
    return `${m}m ${s % 60}s`;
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
        body:    JSON.stringify({ login_id: loginId, user_agent: navigator.userAgent }),
      });
      if (!res.ok) return;
      const data = await res.json();
      _actToken  = data.session_token;
      _loginAt   = data.login_at ? new Date(data.login_at) : null;
      localStorage.setItem(LS_KEY, _actToken);
      _startHeartbeat();
      _startDashPoll();
      _startLocalTick();
    } catch (e) {
      console.debug('[ActivityTracker] login error:', e.message);
    }
  }

  // ── End session ────────────────────────────────────────────────────────────
  // IMPORTANT: This is called by signOut() only — NOT by pagehide/beforeunload.
  // Page refresh, password change, and navigation must NOT close the session.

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
    } catch { /* silent */ }

    // Only remove the activity token when explicitly signing out
    // so that on next login the token is gone and a new session starts.
    localStorage.removeItem(LS_KEY);
    _actToken = null;
    _loginAt  = null;
  }

  // ── Sign out (public) ──────────────────────────────────────────────────────
  // Called by core.js logout(). This is the ONLY path that ends the session
  // and removes the activity token.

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

      // Re-sync _loginAt from server so the local tick stays accurate.
      if (data.session?.is_active && typeof data.session.active_sec === 'number') {
        _loginAt = new Date(Date.now() - data.session.active_sec * 1000);
      }

      // Store completed baseline values so the local tick can add live seconds on top.
      // today.active_sec = completed_today + cur_sec. We want just completed_today.
      // server gives us session.active_sec (cur_sec), so: completed = today - cur_sec.
      const curSec = data.session?.active_sec || 0;
      _todayComp = Math.max(0, (data.today?.active_sec || 0) - curSec);
      _totalComp = Math.max(0, (data.total?.lifetime_sec || 0) - curSec);

      _updateDisplay(data);
    } catch { /* silent */ }
  }

  // ── Local 1s tick ─────────────────────────────────────────────────────────
  // Updates Session, Today, and Total every second between server polls.
  // Session = seconds since current login_at (resets on new login).
  // Today   = completed today seconds + live session seconds.
  // Total   = completed lifetime seconds + live session seconds.
  // The server poll re-syncs the baseline values every 30s.

  function _startLocalTick() {
    clearInterval(_tickInterval);
    _tickInterval = setInterval(() => {
      if (!_loginAt) return;
      const cur_sec    = Math.max(0, Math.floor((Date.now() - _loginAt.getTime()) / 1000));
      const today_sec  = _todayComp + cur_sec;
      const total_sec  = _totalComp + cur_sec;

      // Session — HH:MM:SS, resets on every new login
      _set('session-time',    _fmtHMS(cur_sec));
      _set('act-session-val', _fmtHMS(cur_sec));

      // Today — HH:MM:SS, total online today
      _set('today-time',   _fmtHMS(today_sec));
      _set('act-today-val', _fmtHMS(today_sec));

      // Total sidebar — compact format ("1d 12h 29m")
      _set('total-time', _fmtCompact(total_sec));

      // Total Spend card — HH:MM:SS
      _set('act-total-val', _fmtHMS(total_sec));
    }, 1000);
  }

  // ── Update all display elements ────────────────────────────────────────────
  // The local tick (every 1s) owns: session-time, today-time, total-time,
  // act-session-val, act-today-val, act-total-val.
  // This function (called every 30s on server poll) owns everything else,
  // and resets the tick's baseline values via _todayComp / _totalComp.

  function _updateDisplay(data) {
    // ── Sidebar (left panel) ──────────────────────────────────────────────
    // Written by server poll as a sync point. The tick overrides 1s later.
    _set('session-time', data.session?.active        || '00:00:00');
    _set('today-time',   data.today?.active           || '00:00:00');
    _set('total-time',   data.total?.lifetime_compact || '—');

    // ── Login Activity section — stat cards ───────────────────────────────
    _set('act-session-val',    data.session?.active     || '—');
    _set('act-today-val',      data.today?.active        || '—');
    _set('act-total-val',      data.total?.lifetime      || '—');
    _set('act-total-days-val', data.total?.lifetime_days || '—');

    // ── First / Last access (not touched by tick) ─────────────────────────
    _set('act-first-access', data.first_access?.display || '—');
    _set('act-last-access',  data.last_access?.display  || '—');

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
