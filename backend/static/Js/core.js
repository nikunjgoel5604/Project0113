/**
 * core.js — Kore_data-ex Core Module  v6.0
 *
 * CHANGES vs v5.1
 * ─────────────────────────────────────────────────────────────
 * NOTIF 1  NotificationManager — hybrid local + server storage
 *           · Loads notifications from /notifications API on init
 *           · Falls back to localStorage if unauthenticated
 *           · Syncs read/unread state to server via POST endpoints
 *
 * NOTIF 2  markUnread(id) added
 *           Users can re-open a notification and mark it unread.
 *
 * NOTIF 3  Per-item action menu
 *           Each notification row has a ⋯ button that reveals:
 *             "Mark as Read" / "Mark as Unread"  (toggles)
 *           Plus a navigation arrow if source_section is set.
 *
 * NOTIF 4  renderPanel() rebuilt
 *           · Shows full message on click (expand/collapse)
 *           · Navigate to source section via "→ Go to source" link
 *           · Per-item read/unread toggle button
 *           · "Mark all read" button at top
 *
 * NOTIF 5  Server polling
 *           Polls /notifications/unread-count every 30 s to pick up
 *           server-generated notifications (e.g. from /upload).
 *
 * KEPT from v5.1 (unchanged):
 *   · authGuard 401/403-only redirect
 *   · ThemeManager
 *   · SessionManager (all 3 fixes)
 *   · loadSidebarUser
 *   · initSidebar
 *   · logout / changePassword
 */


// ─── Auth Guard ───────────────────────────────────────────────────────────────

(async function authGuard() {
  const token = localStorage.getItem('kore_token');
  if (!token) { window.location.href = '/'; return; }

  try {
    const res = await fetch('/auth/verify', {
      headers: { 'Authorization': 'Bearer ' + token }
    });
    if (res.status === 401 || res.status === 403) {
      localStorage.removeItem('kore_token');
      window.location.href = '/';
    }
  } catch {
    console.warn('[authGuard] Network error during token verify — staying on page.');
  }
})();


// ─── Theme ────────────────────────────────────────────────────────────────────

const ThemeManager = (() => {
  const STORAGE_KEY = 'kore_theme';

  function apply(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(STORAGE_KEY, theme);
    updateToggleBtn(theme);
  }

  function updateToggleBtn(theme) {
    const btn = document.getElementById('theme-toggle-btn');
    if (!btn) return;
    btn.textContent = theme === 'dark' ? '☀️' : '🌙';
    btn.title = theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode';
    btn.setAttribute('aria-label', btn.title);
  }

  function toggle() {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    apply(current === 'dark' ? 'light' : 'dark');
  }

  function init() {
    const saved     = localStorage.getItem(STORAGE_KEY);
    const preferred = window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
    apply(saved || preferred);
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) btn.addEventListener('click', toggle);
  }

  return { init, toggle, apply };
})();


// ─── Notifications ────────────────────────────────────────────────────────────

const NotificationManager = (() => {
  const LS_KEY = 'kore_notifications';   // localStorage fallback key
  let notifications  = [];
  let _pollInterval  = null;
  let _serverMode    = false;   // true once we confirm the server API is available

  // ── Storage helpers ────────────────────────────────────────────────────────

  function _loadLocal() {
    try { notifications = JSON.parse(localStorage.getItem(LS_KEY) || '[]'); }
    catch { notifications = []; }
  }

  function _saveLocal() {
    localStorage.setItem(LS_KEY, JSON.stringify(notifications.slice(0, 50)));
  }

  function _token() { return localStorage.getItem('kore_token') || ''; }

  function _authHeader() {
    return { 'Authorization': 'Bearer ' + _token(), 'Content-Type': 'application/json' };
  }

  // ── Server sync ────────────────────────────────────────────────────────────

  async function _fetchFromServer() {
    if (!_token()) return false;
    try {
      const res = await fetch('/notifications', { headers: _authHeader() });
      if (!res.ok) return false;
      const data = await res.json();
      // Normalise server format to match local format
      notifications = (data.notifications || []).map(n => ({
        id:             n.id,
        message:        n.message,
        type:           n.type,
        link:           n.source_section || null,
        read:           !!n.is_read,
        ts:             n.created_at,
        source_section: n.source_section || null,
        _server:        true,   // flag: this item came from server
      }));
      _serverMode = true;
      return true;
    } catch {
      return false;
    }
  }

  async function _pollUnreadCount() {
    if (!_token()) return;
    try {
      const res = await fetch('/notifications/unread-count', { headers: _authHeader() });
      if (!res.ok) return;
      const data   = await res.json();
      const server = data.unread_count || 0;
      const local  = getUnreadCount();
      // If server count differs, re-fetch the full list
      if (server !== local) {
        await _fetchFromServer();
        renderBadge();
        // Re-render panel if it's open
        const panel = document.getElementById('notif-panel');
        if (panel?.classList.contains('open')) renderPanel();
      }
    } catch { /* silent */ }
  }

  // ── Core operations ────────────────────────────────────────────────────────

  /**
   * Add a local notification (optimistic — does NOT write to server).
   * Used by frontend events (upload start, simulation start, etc.)
   */
  function add(message, type = 'info', link = null) {
    const notif = {
      id:             Date.now(),
      message,
      type,
      link,
      read:           false,
      ts:             new Date().toISOString(),
      source_section: link,
      _server:        false,
    };
    notifications.unshift(notif);
    notifications = notifications.slice(0, 50);
    _saveLocal();
    renderBadge();
    return notif;
  }

  async function markRead(id) {
    const n = notifications.find(n => n.id === id);
    if (!n || n.read) return;
    n.read = true;

    if (n._server) {
      try {
        await fetch(`/notifications/${id}/read`, { method: 'POST', headers: _authHeader() });
      } catch { /* optimistic — UI already updated */ }
    }
    _saveLocal();
    renderBadge();
    renderPanel();
  }

  async function markUnread(id) {
    const n = notifications.find(n => n.id === id);
    if (!n || !n.read) return;
    n.read = false;

    if (n._server) {
      try {
        await fetch(`/notifications/${id}/unread`, { method: 'POST', headers: _authHeader() });
      } catch { /* optimistic */ }
    }
    _saveLocal();
    renderBadge();
    renderPanel();
  }

  async function markAllRead() {
    notifications.forEach(n => n.read = true);

    if (_serverMode) {
      try {
        await fetch('/notifications/read-all', { method: 'POST', headers: _authHeader() });
      } catch { /* optimistic */ }
    }
    _saveLocal();
    renderBadge();
    renderPanel();
  }

  function getUnreadCount() {
    return notifications.filter(n => !n.read).length;
  }

  // ── Badge ──────────────────────────────────────────────────────────────────

  function renderBadge() {
    const badge = document.getElementById('notif-badge');
    if (!badge) return;
    const count = getUnreadCount();
    badge.textContent   = count > 9 ? '9+' : count;
    badge.style.display = count > 0 ? 'flex' : 'none';
  }

  // ── Panel ──────────────────────────────────────────────────────────────────

  function renderPanel() {
    const list = document.getElementById('notif-list');
    if (!list) return;

    const esc = window.escapeHtml || (s => String(s));
    const ago = window.timeAgo    || (s => s);

    if (notifications.length === 0) {
      list.innerHTML = '<p class="notif-empty">No notifications yet</p>';
      return;
    }

    list.innerHTML = notifications.map(n => {
      const readLabel   = n.read ? 'Mark as Unread' : 'Mark as Read';
      const readAction  = n.read
        ? `NotificationManager.markUnread(${n.id})`
        : `NotificationManager.markRead(${n.id})`;

      const navBtn = n.source_section
        ? `<button class="notif-action-nav" title="Go to ${n.source_section}"
                   onclick="event.stopPropagation();
                            if(window.showSection) showSection('${n.source_section}');
                            NotificationManager.markRead(${n.id});
                            document.getElementById('notif-panel').classList.remove('open');">
             → Go to source
           </button>`
        : '';

      return `
        <div class="notif-item ${n.read ? 'read' : 'unread'} notif-${n.type}"
             data-id="${n.id}">
          <div class="notif-row-top" onclick="NotificationManager.markRead(${n.id}); this.closest('.notif-item').classList.toggle('expanded')">
            <span class="notif-dot"></span>
            <div class="notif-content">
              <p class="notif-message">${esc(n.message)}</p>
              <span class="notif-time">${ago(n.ts)}</span>
            </div>
          </div>
          <div class="notif-actions">
            ${navBtn}
            <button class="notif-action-read" onclick="event.stopPropagation(); ${readAction}">
              ${readLabel}
            </button>
          </div>
        </div>
      `;
    }).join('');
  }

  // ── Toggle panel ──────────────────────────────────────────────────────────

  function togglePanel() {
    const panel = document.getElementById('notif-panel');
    if (!panel) return;
    const isOpen = panel.classList.toggle('open');
    if (isOpen) renderPanel();
  }

  // ── Init ───────────────────────────────────────────────────────────────────

  async function init() {
    // Try server first; fall back to localStorage
    const serverOk = await _fetchFromServer();
    if (!serverOk) _loadLocal();

    renderBadge();

    const bell = document.getElementById('notif-bell');
    if (bell) bell.addEventListener('click', (e) => { e.stopPropagation(); togglePanel(); });

    const markAllBtn = document.getElementById('notif-mark-all');
    if (markAllBtn) markAllBtn.addEventListener('click', markAllRead);

    // Close panel on outside click
    document.addEventListener('click', (e) => {
      const panel = document.getElementById('notif-panel');
      const bell  = document.getElementById('notif-bell');
      if (panel && !panel.contains(e.target) && e.target !== bell) {
        panel.classList.remove('open');
      }
    });

    // Poll for server-generated notifications every 30 s
    if (_token()) {
      _pollInterval = setInterval(_pollUnreadCount, 30_000);
    }
  }

  return {
    init,
    add,
    markRead,
    markUnread,
    markAllRead,
    getUnreadCount,
    renderBadge,
    renderPanel,
    togglePanel,
  };
})();


// ─── Session Timer ────────────────────────────────────────────────────────────

const SessionManager = (() => {
  let sessionStart  = Date.now();
  let todayStart    = Date.now();
  let sessionSec    = 0;
  let todaySec      = 0;
  let timerInterval = null;
  let _flushTick    = 0;

  function _loadTodayBase() {
    const key = 'kore_today_' + new Date().toDateString();
    return parseInt(localStorage.getItem(key) || '0');
  }

  const _todayBase = _loadTodayBase();

  function formatDuration(seconds) {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  function _flush() {
    const today = new Date().toDateString();
    localStorage.setItem('kore_today_' + today, _todayBase + todaySec);
    localStorage.setItem('kore_total_sec',
      parseInt(localStorage.getItem('kore_total_sec') || '0') + 1
    );
  }

  function tick() {
    sessionSec = Math.floor((Date.now() - sessionStart) / 1000);
    todaySec   = Math.floor((Date.now() - todayStart)   / 1000);

    // FIX v8.1: #session-time, #today-time, #total-time are now owned by
    // ActivityTracker (activity_tracker_ui.js) which writes server-authoritative
    // HH:MM:SS values every 30s. Writing here caused format conflicts
    // ("5s" vs "00:00:05") and flicker. getStats() below is preserved.

    _flushTick++;
    if (_flushTick % 10 === 0) _flush();
  }

  function start() {
    sessionStart  = Date.now();
    todayStart    = Date.now();
    timerInterval = setInterval(tick, 1000);
  }

  function stop() {
    clearInterval(timerInterval);
    _flush();
  }

  function getStats() {
    return {
      sessionSec,
      todaySec:   _todayBase + todaySec,
      totalSec:   parseInt(localStorage.getItem('kore_total_sec') || '0'),
      loginCount: parseInt(localStorage.getItem('kore_login_count') || '0')
    };
  }

  return { start, stop, getStats, formatDuration };
})();


// ─── Sidebar User ─────────────────────────────────────────────────────────────

function loadSidebarUser() {
  const name    = localStorage.getItem('kore_name')    || 'User';
  const email   = localStorage.getItem('kore_email')   || '';
  const loginId = localStorage.getItem('kore_user_id') || '';

  const nameEl   = document.getElementById('sidebar-name');
  const emailEl  = document.getElementById('sidebar-email');
  const avatarEl = document.getElementById('sidebar-avatar');

  if (nameEl)  nameEl.textContent  = name;
  if (emailEl) emailEl.textContent = email;

  if (avatarEl) {
    const initials = (name && name !== 'User')
      ? name.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()
      : '?';
    avatarEl.textContent = initials;
    const hue = [...name].reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360;
    avatarEl.style.background = `hsl(${hue}, 55%, 40%)`;
  }

  const modalName    = document.getElementById('account-name-display');
  const modalEmail   = document.getElementById('account-email-display');
  const modalLoginId = document.getElementById('account-login-id-display');
  if (modalName)    modalName.textContent    = name;
  if (modalEmail)   modalEmail.textContent   = email;
  if (modalLoginId) modalLoginId.textContent = loginId || '—';
}


// ─── Logout ───────────────────────────────────────────────────────────────────

async function logout() {
  if (!confirm('Sign out of Kore?')) return;
  const token = localStorage.getItem('kore_token');
  SessionManager.stop();

  // FIX v8.1: Tell ActivityTracker this is a real sign-out (not a refresh).
  // signOut() closes the activity session in DB and removes the activity token
  // from localStorage so the next login starts a fresh session correctly.
  if (window.ActivityTracker?.signOut) {
    try { await ActivityTracker.signOut(); } catch { /* ignore */ }
  }

  try {
    await fetch('/auth/logout', { method: 'POST', headers: { 'Authorization': 'Bearer ' + token } });
  } catch { /* ignore */ }
  ['kore_token', 'kore_user_id', 'kore_name', 'kore_email', 'kore_login_id', 'kore_activity_token']
    .forEach(k => localStorage.removeItem(k));
  window.location.href = '/';
}


// ─── Account Info ─────────────────────────────────────────────────────────────

function changePassword() {
  const msgEl = document.getElementById('pw-change-msg');
  if (msgEl) {
    msgEl.style.display = 'block';
    msgEl.textContent   = '🔐 Kore uses OTP-based login — no password is stored or required.';
    msgEl.className     = 'pw-msg info';
  }
}


// ─── Sidebar Navigation ───────────────────────────────────────────────────────

function initSidebar() {
  const hamburger = document.getElementById('sidebar-hamburger');
  const sidebar   = document.getElementById('sidebar');
  const overlay   = document.getElementById('sidebar-overlay');

  if (hamburger && sidebar) {
    hamburger.addEventListener('click', () => {
      sidebar.classList.toggle('open');
      overlay?.classList.toggle('visible');
    });
  }
  if (overlay) {
    overlay.addEventListener('click', () => {
      sidebar?.classList.remove('open');
      overlay.classList.remove('visible');
    });
  }

  document.querySelectorAll('.sidebar-group-header').forEach(header => {
    header.addEventListener('click', () => {
      const group = header.closest('.sidebar-group');
      group?.classList.toggle('collapsed');
      const arrow = header.querySelector('.group-arrow');
      if (arrow) arrow.style.transform = group?.classList.contains('collapsed') ? 'rotate(-90deg)' : '';
    });
  });

  document.querySelectorAll('.nav-item[data-section]').forEach(item => {
    item.addEventListener('click', () => {
      document.querySelectorAll('.nav-item').forEach(i => i.classList.remove('active'));
      item.classList.add('active');
    });
  });
}


// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  loadSidebarUser();
  SessionManager.start();
  ThemeManager.init();
  NotificationManager.init();
  initSidebar();
});


// ─── Global Exports ───────────────────────────────────────────────────────────

window.loadSidebarUser     = loadSidebarUser;
window.logout              = logout;
window.changePassword      = changePassword;
window.NotificationManager = NotificationManager;
window.ThemeManager        = ThemeManager;
window.SessionManager      = SessionManager;
