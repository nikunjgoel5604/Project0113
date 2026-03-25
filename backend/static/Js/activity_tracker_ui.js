/**
 * activity_tracker_ui.js — Kore_data-ex Activity Tracking  v1.0
 *
 * Drop-in frontend module. Add to home.html:
 *   <script src="/static/Js/activity_tracker_ui.js"></script>
 *
 * This module:
 *   1. Calls POST /activity/login on page load (stores activity_token)
 *   2. Sends POST /activity/heartbeat every 60 s
 *   3. Calls POST /activity/logout on page unload
 *   4. Populates the sidebar session stats from GET /activity/dashboard
 *   5. Exposes ActivityTracker.renderHistoryTable(containerId) for the
 *      History section
 *
 * DOES NOT change the existing sidebar session timer — it enhances it
 * with server-backed data.
 */

const ActivityTracker = (() => {
  'use strict';

  const API_BASE  = '';                              // same-origin
  const HEARTBEAT = 60_000;                          // 60 s
  const LS_ACT    = 'kore_activity_token';

  let _actToken      = localStorage.getItem(LS_ACT) || null;
  let _heartbeatId   = null;
  let _dashInterval  = null;

  // ── Auth header ────────────────────────────────────────────────────────────

  function _authHeader() {
    const t = localStorage.getItem('kore_token') || '';
    return {
      'Authorization': 'Bearer ' + t,
      'Content-Type':  'application/json',
    };
  }

  // ── Login (called on page load) ────────────────────────────────────────────

  async function startSession() {
    const loginId = localStorage.getItem('kore_login_id') || '';
    if (!loginId) return;

    // If we already have a token from this tab session, just continue
    if (_actToken) {
      _startHeartbeat();
      _startDashboardPoller();
      return;
    }

    try {
      const res = await fetch(API_BASE + '/activity/login', {
        method:  'POST',
        headers: _authHeader(),
        body: JSON.stringify({
          login_id:   loginId,
          user_agent: navigator.userAgent,
        }),
      });
      if (!res.ok) return;
      const data = await res.json();
      _actToken = data.session_token;
      localStorage.setItem(LS_ACT, _actToken);
      _startHeartbeat();
      _startDashboardPoller();
    } catch (e) {
      console.debug('[ActivityTracker] startSession error:', e);
    }
  }

  // ── Logout (called on tab close / explicit logout) ─────────────────────────

  async function endSession() {
    if (!_actToken) return;
    try {
      await fetch(API_BASE + '/activity/logout', {
        method:  'POST',
        headers: _authHeader(),
        body:    JSON.stringify({ session_token: _actToken }),
        keepalive: true,   // works even on beforeunload
      });
    } catch { /* silent */ }
    localStorage.removeItem(LS_ACT);
    _actToken = null;
    clearInterval(_heartbeatId);
    clearInterval(_dashInterval);
  }

  // ── Heartbeat ──────────────────────────────────────────────────────────────

  function _startHeartbeat() {
    clearInterval(_heartbeatId);
    _heartbeatId = setInterval(async () => {
      if (!_actToken) return;
      try {
        await fetch(API_BASE + '/activity/heartbeat', {
          method:  'POST',
          headers: _authHeader(),
          body:    JSON.stringify({ session_token: _actToken }),
        });
      } catch { /* silent */ }
    }, HEARTBEAT);
  }

  // ── Dashboard polling ──────────────────────────────────────────────────────

  function _startDashboardPoller() {
    _fetchAndRenderDashboard();
    clearInterval(_dashInterval);
    _dashInterval = setInterval(_fetchAndRenderDashboard, 30_000);
  }

  async function _fetchAndRenderDashboard() {
    try {
      const res = await fetch(API_BASE + '/activity/dashboard', {
        headers: _authHeader(),
      });
      if (!res.ok) return;
      const data = await res.json();
      _updateSidebarStats(data);
    } catch { /* silent */ }
  }

  // ── Sidebar stats update ──────────────────────────────────────────────────

  function _updateSidebarStats(data) {
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el && val != null) el.textContent = val;
    };

    // Session time — live from server
    set('session-time',  data.session?.active     || '00:00:00');
    set('today-time',    data.today?.active        || '00:00:00');
    set('total-time',    data.total?.lifetime_days || '00:00:00');

    // First / Last access badges (if elements exist)
    set('first-access-display', data.first_access?.display);
    set('last-access-display',  data.last_access?.display);
  }

  // ── History table renderer ─────────────────────────────────────────────────

  /**
   * renderHistoryTable(containerId, limit?)
   * Fetches history and renders a table inside the given container.
   * Call this when the user navigates to a History section.
   */
  async function renderHistoryTable(containerId, limit = 30) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = '<div class="empty-state"><p>Loading history…</p></div>';

    try {
      const res = await fetch(`${API_BASE}/activity/history?limit=${limit}`, {
        headers: _authHeader(),
      });
      if (!res.ok) throw new Error('History fetch failed');
      const data = await res.json();

      if (!data.records?.length) {
        container.innerHTML = '<div class="empty-state"><p>No activity history yet.</p></div>';
        return;
      }

      const rows = data.records.map(r => `
        <tr>
          <td>${_esc(r.date_display)}</td>
          <td>${_esc(r.session_display)}</td>
          <td style="font-family:var(--font-mono)">${_esc(r.today_spend)}</td>
          <td>${r.login_count} / ${r.logout_count}</td>
          <td style="font-family:var(--font-mono)">${_esc(r.total_spend_days)}</td>
        </tr>`).join('');

      container.innerHTML = `
        <div style="font-size:0.82rem; color:var(--text-muted); margin-bottom:0.75rem;">
          Showing ${data.records.length} day(s) of activity
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Session Start</th>
                <th>Today Spend</th>
                <th>Logins / Logouts</th>
                <th>Total Spend</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `;
    } catch (e) {
      container.innerHTML = '<div class="empty-state"><p>Could not load history.</p></div>';
    }
  }

  // ── Login Activity Summary renderer ───────────────────────────────────────

  /**
   * renderLoginActivity(containerId)
   * Shows the formatted Login Activity summary with First/Last access
   * and the full history table — matching the required UI output format.
   */
  async function renderLoginActivity(containerId) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.innerHTML = '<div class="empty-state"><p>Loading…</p></div>';

    try {
      const res = await fetch(API_BASE + '/activity/login-activity', {
        headers: _authHeader(),
      });
      if (!res.ok) throw new Error('login-activity fetch failed');
      const d = await res.json();

      const rows = (d.table || []).map(r => `
        <tr>
          <td>${_esc(r.date_display)}</td>
          <td>${_esc(r.session_display)}</td>
          <td style="font-family:var(--font-mono)">${_esc(r.today_spend)}</td>
          <td>${r.login_count} / ${r.logout_count}</td>
          <td style="font-family:var(--font-mono)">${_esc(r.total_spend_days)}</td>
        </tr>`).join('');

      container.innerHTML = `
        <div style="
          background:var(--surface);
          border:1px solid var(--border);
          border-radius:var(--radius);
          padding:1.5rem;
          margin-bottom:1.25rem;
        ">
          <h2 style="font-family:var(--font-display); font-size:1rem; font-weight:700;
                     margin-bottom:1rem; letter-spacing:-0.01em;">Login Activity</h2>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:1rem; margin-bottom:1.25rem;">
            <div style="background:var(--surface-2); border-radius:8px; padding:1rem;">
              <div style="font-size:0.7rem; color:var(--text-muted); text-transform:uppercase;
                          letter-spacing:0.06em; margin-bottom:0.35rem;">First Access</div>
              <div style="font-size:0.85rem; font-weight:600; color:var(--accent);">
                ${_esc(d.first_access?.display || '—')}
              </div>
            </div>
            <div style="background:var(--surface-2); border-radius:8px; padding:1rem;">
              <div style="font-size:0.7rem; color:var(--text-muted); text-transform:uppercase;
                          letter-spacing:0.06em; margin-bottom:0.35rem;">Last Access</div>
              <div style="font-size:0.85rem; font-weight:600; color:var(--accent-2);">
                ${_esc(d.last_access?.display || '—')}
              </div>
            </div>
          </div>

          <div style="border-top:1px solid var(--border); padding-top:1rem;">
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Session</th>
                    <th>Today Spend</th>
                    <th>Login / Logout</th>
                    <th>Total Spend</th>
                  </tr>
                </thead>
                <tbody>
                  ${rows || '<tr><td colspan="5" class="empty-cell">No records yet</td></tr>'}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      `;
    } catch {
      container.innerHTML = '<div class="empty-state"><p>Could not load login activity.</p></div>';
    }
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  function _esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // ── Wire up unload event ───────────────────────────────────────────────────

  // Use visibilitychange instead of beforeunload for reliability on mobile
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      endSession();
    }
  });

  // Also handle explicit browser close
  window.addEventListener('beforeunload', () => {
    endSession();
  });

  // ── Public API ─────────────────────────────────────────────────────────────

  return {
    startSession,
    endSession,
    renderHistoryTable,
    renderLoginActivity,
  };

})();

// ── Auto-start on DOM ready ────────────────────────────────────────────────

window.ActivityTracker = ActivityTracker;

document.addEventListener('DOMContentLoaded', () => {
  // Only auto-start if the user is authenticated
  if (localStorage.getItem('kore_token')) {
    ActivityTracker.startSession();
  }
});
