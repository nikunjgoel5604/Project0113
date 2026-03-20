/**
 * workspace.js — Kore_data-ex Workspace Module  v5.1
 *
 * FIXES vs v5.0
 * ─────────────────────────────────────────────────────────────
 * FIX 1  permanentlyDelete() — NO CONFIRMATION
 *         The Delete button in the recycle bin called
 *         permanentlyDelete() with zero confirmation. One
 *         accidental click caused irreversible data loss.
 *         Added a confirm() dialog before deletion.
 *
 * FIX 2  createWorkspace() — ID COLLISION RISK
 *         IDs were 'ws_' + Date.now(). Two rapid clicks in the
 *         same millisecond could produce the same ID. Added a
 *         random suffix to make collisions essentially impossible.
 *
 * FIX 3  openWorkspace() — SECTION DOES NOT EXIST
 *         Called showSection('workspace-detail') but
 *         #section-workspace-detail is not in home.html.
 *         Navigation was silently broken. Added a guard that
 *         logs a clear warning and falls back to showing the
 *         workspace name in the workspaces section header.
 */

const WorkspaceManager = (() => {
  const WS_KEY  = 'kore_workspaces';
  const BIN_KEY = 'kore_recycleBin';

  // ── Storage helpers ──────────────────────────────────────────────────────────

  function getWorkspaces() {
    try { return JSON.parse(localStorage.getItem(WS_KEY) || '[]'); }
    catch { return []; }
  }

  function saveWorkspaces(arr) {
    localStorage.setItem(WS_KEY, JSON.stringify(arr));
  }

  function getRecycleBin() {
    try { return JSON.parse(localStorage.getItem(BIN_KEY) || '[]'); }
    catch { return []; }
  }

  function saveRecycleBin(arr) {
    localStorage.setItem(BIN_KEY, JSON.stringify(arr));
  }

  // ── CRUD ─────────────────────────────────────────────────────────────────────

  function createWorkspace(name, description = '') {
    if (!name?.trim()) return null;

    // FIX 2: Random suffix prevents ID collision on rapid clicks
    const id = 'ws_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);

    const ws = {
      id,
      name:        name.trim(),
      description: description.trim(),
      created:     new Date().toISOString(),
      files:       [],
      color:       randomColor()
    };
    const all = getWorkspaces();
    all.unshift(ws);
    saveWorkspaces(all);
    NotificationManager.add(`Workspace "${ws.name}" created`, 'success');
    return ws;
  }

  function deleteWorkspace(id) {
    const all = getWorkspaces();
    const idx = all.findIndex(w => w.id === id);
    if (idx === -1) return;
    const [ws] = all.splice(idx, 1);
    saveWorkspaces(all);

    const bin = getRecycleBin();
    bin.unshift({ ...ws, deletedAt: new Date().toISOString() });
    saveRecycleBin(bin.slice(0, 50));
    NotificationManager.add(`"${ws.name}" moved to recycle bin`, 'info');
  }

  function restoreWorkspace(id) {
    const bin = getRecycleBin();
    const idx = bin.findIndex(w => w.id === id);
    if (idx === -1) return;
    const [ws] = bin.splice(idx, 1);
    delete ws.deletedAt;
    saveRecycleBin(bin);
    const all = getWorkspaces();
    all.unshift(ws);
    saveWorkspaces(all);
    NotificationManager.add(`"${ws.name}" restored`, 'success');
  }

  // FIX 1: Added confirm() before permanent deletion
  function permanentlyDelete(id) {
    const bin = getRecycleBin();
    const ws  = bin.find(w => w.id === id);
    const name = ws?.name || 'this workspace';
    if (!confirm(`Permanently delete "${name}"? This cannot be undone.`)) return;
    saveRecycleBin(bin.filter(w => w.id !== id));
    NotificationManager.add(`"${name}" permanently deleted`, 'warning');
  }

  // FIX 3: Guard against missing section-workspace-detail in home.html
  function openWorkspace(id) {
    const ws = getWorkspaces().find(w => w.id === id);
    if (!ws) return;
    window._activeWorkspace = ws;

    const section = document.getElementById('section-workspace-detail');
    if (section) {
      // Detail section exists — navigate to it
      if (window.showSection) showSection('workspace-detail');
      renderWorkspaceDetail(ws);
    } else {
      // FIX 3: Section not yet in home.html — show inline in workspaces grid
      console.warn('[WorkspaceManager] #section-workspace-detail not found. '
        + 'Add it to home.html to enable workspace detail view.');
      // Fallback: show a modal-style overlay with workspace details
      _showWorkspaceDetailFallback(ws);
    }
  }

  function _showWorkspaceDetailFallback(ws) {
    // Inject a temporary detail view above the workspaces grid
    const grid = document.getElementById('workspaces-grid');
    if (!grid) return;

    const existing = document.getElementById('ws-detail-inline');
    if (existing) existing.remove();

    const div = document.createElement('div');
    div.id = 'ws-detail-inline';
    div.className = 'ws-detail-card';
    div.innerHTML = `
      <div class="ws-detail-header">
        <h2>${escapeHtml(ws.name)}</h2>
        <button class="modal-btn-cancel" onclick="document.getElementById('ws-detail-inline').remove()">✕ Close</button>
      </div>
      <p>${escapeHtml(ws.description || 'No description')}</p>
      <p>Created: ${formatDate(ws.created)}</p>
      <div id="ws-files-list"></div>
    `;
    grid.parentNode.insertBefore(div, grid);
    renderWorkspaceDetail(ws);
  }

  // ── Render ───────────────────────────────────────────────────────────────────

  function renderWorkspaces(filterQuery = '') {
    const container = document.getElementById('workspaces-grid');
    if (!container) return;

    let all = getWorkspaces();
    const q = filterQuery.toLowerCase().trim();
    if (q) all = all.filter(w =>
      w.name.toLowerCase().includes(q) ||
      (w.description || '').toLowerCase().includes(q)
    );

    if (all.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">📁</div>
          <p>${q ? 'No workspaces match your search.' : 'No workspaces yet.'}</p>
          ${!q ? '<button class="btn-primary" onclick="openCreateWorkspaceModal()">Create Workspace</button>' : ''}
        </div>`;
      return;
    }

    container.innerHTML = all.map(ws => `
      <div class="workspace-card" data-id="${ws.id}" style="--ws-color:${ws.color}">
        <div class="ws-color-bar"></div>
        <div class="ws-card-body">
          <h3 class="ws-name">${escapeHtml(ws.name)}</h3>
          <p class="ws-desc">${escapeHtml(ws.description || 'No description')}</p>
          <div class="ws-meta">
            <span class="ws-files">${ws.files?.length || 0} files</span>
            <span class="ws-date">${formatDate(ws.created)}</span>
          </div>
        </div>
        <div class="ws-actions">
          <button class="ws-btn open"
                  onclick="WorkspaceManager.openWorkspace('${ws.id}')"
                  title="Open">📂</button>
          <button class="ws-btn share"
                  onclick="openShareModal('${ws.id}')"
                  title="Share">🔗</button>
          <button class="ws-btn delete"
                  onclick="WorkspaceManager.deleteWorkspace('${ws.id}'); WorkspaceManager.renderWorkspaces()"
                  title="Move to Recycle Bin">🗑</button>
        </div>
      </div>
    `).join('');
  }

  function renderRecycleBin() {
    const container = document.getElementById('recycle-bin-list');
    if (!container) return;
    const bin = getRecycleBin();

    if (bin.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-icon">♻️</div><p>Recycle bin is empty</p></div>';
      return;
    }

    container.innerHTML = bin.map(ws => `
      <div class="bin-item">
        <div class="bin-info">
          <span class="bin-name">${escapeHtml(ws.name)}</span>
          <span class="bin-date">Deleted ${timeAgo(ws.deletedAt)}</span>
        </div>
        <div class="bin-actions">
          <button class="btn-sm btn-success"
                  onclick="WorkspaceManager.restoreWorkspace('${ws.id}'); WorkspaceManager.renderRecycleBin()">
            Restore
          </button>
          <button class="btn-sm btn-danger"
                  onclick="WorkspaceManager.permanentlyDelete('${ws.id}'); WorkspaceManager.renderRecycleBin()">
            Delete Forever
          </button>
        </div>
      </div>
    `).join('');
  }

  function renderWorkspaceDetail(ws) {
    const titleEl = document.getElementById('ws-detail-name');
    const filesEl = document.getElementById('ws-files-list');
    if (titleEl) titleEl.textContent = ws.name;
    if (!filesEl) return;

    if (!ws.files || ws.files.length === 0) {
      filesEl.innerHTML = '<div class="empty-state"><p>No files in this workspace yet.</p></div>';
      return;
    }
    filesEl.innerHTML = ws.files.map(f => `
      <div class="file-item">
        <span class="file-icon">📄</span>
        <span class="file-name">${escapeHtml(f.name)}</span>
        <span class="file-size">${f.size || ''}</span>
        <span class="file-date">${formatDate(f.added)}</span>
      </div>
    `).join('');
  }

  // ── Modal ────────────────────────────────────────────────────────────────────

  function openCreateModal() {
    const modal = document.getElementById('modal-create-workspace');
    if (modal) {
      modal.style.display = 'flex';
      document.getElementById('ws-name-input')?.focus();
    }
  }

  function submitCreateWorkspace() {
    const name = document.getElementById('ws-name-input')?.value;
    const desc = document.getElementById('ws-desc-input')?.value;
    if (!name?.trim()) { alert('Please enter a workspace name.'); return; }
    createWorkspace(name, desc);
    closeModal('modal-create-workspace');
    renderWorkspaces();
  }

  // ── Search ───────────────────────────────────────────────────────────────────

  function initSearch() {
    const input = document.getElementById('workspace-search');
    if (!input) return;
    input.addEventListener('input', () => renderWorkspaces(input.value));
  }

  // ── Helpers ──────────────────────────────────────────────────────────────────

  function randomColor() {
    const colors = ['#3b82f6','#10b981','#f59e0b','#ef4444','#8b5cf6','#ec4899','#06b6d4','#84cc16'];
    return colors[Math.floor(Math.random() * colors.length)];
  }

  function formatDate(iso) {
    if (!iso) return '';
    try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); }
    catch { return iso; }
  }

  function init() {
    renderWorkspaces();
    initSearch();
  }

  return {
    init,
    createWorkspace,
    deleteWorkspace,
    restoreWorkspace,
    permanentlyDelete,
    openWorkspace,
    renderWorkspaces,
    renderRecycleBin,
    openCreateModal,
    submitCreateWorkspace
  };
})();

// ─── File Sharing ─────────────────────────────────────────────────────────────

const ShareManager = (() => {
  const SENT_KEY     = 'kore_sharedFiles';
  const RECEIVED_KEY = 'kore_receivedFiles';

  function getSentFiles() {
    try { return JSON.parse(localStorage.getItem(SENT_KEY) || '[]'); } catch { return []; }
  }

  function getReceivedFiles() {
    try { return JSON.parse(localStorage.getItem(RECEIVED_KEY) || '[]'); } catch { return []; }
  }

  function shareFile(targetEmail, fileName, wsName) {
    if (!targetEmail || !fileName) return;
    const sent = getSentFiles();
    sent.unshift({
      id:       Date.now(),
      to:       targetEmail,
      fileName,
      wsName:   wsName || null,   // store workspace NAME not ID (input is a text field)
      sharedAt: new Date().toISOString()
    });
    localStorage.setItem(SENT_KEY, JSON.stringify(sent.slice(0, 100)));
    NotificationManager.add(`File "${fileName}" shared with ${targetEmail}`, 'success');
  }

  function renderSentFiles(filterQuery = '') {
    const container = document.getElementById('shared-files-list');
    if (!container) return;
    let files = getSentFiles();
    if (filterQuery) files = files.filter(f =>
      f.fileName.toLowerCase().includes(filterQuery.toLowerCase()) ||
      f.to.toLowerCase().includes(filterQuery.toLowerCase())
    );
    if (!files.length) {
      container.innerHTML = '<div class="empty-state"><p>No files shared yet.</p></div>';
      return;
    }
    container.innerHTML = files.map(f => `
      <div class="file-item">
        <span class="file-icon">📤</span>
        <div class="file-info">
          <span class="file-name">${escapeHtml(f.fileName)}</span>
          <span class="file-to">→ ${escapeHtml(f.to)}</span>
        </div>
        <span class="file-date">${timeAgo(f.sharedAt)}</span>
      </div>`).join('');
  }

  function renderReceivedFiles(filterQuery = '') {
    const container = document.getElementById('received-files-list');
    if (!container) return;
    let files = getReceivedFiles();
    if (filterQuery) files = files.filter(f =>
      f.fileName?.toLowerCase().includes(filterQuery.toLowerCase()) ||
      f.from?.toLowerCase().includes(filterQuery.toLowerCase())
    );
    if (!files.length) {
      container.innerHTML = '<div class="empty-state"><p>No files received yet.</p></div>';
      return;
    }
    container.innerHTML = files.map(f => `
      <div class="file-item">
        <span class="file-icon">📥</span>
        <div class="file-info">
          <span class="file-name">${escapeHtml(f.fileName || 'Unknown')}</span>
          <span class="file-from">from ${escapeHtml(f.from || 'Unknown')}</span>
        </div>
        <span class="file-date">${timeAgo(f.receivedAt || f.ts)}</span>
      </div>`).join('');
  }

  function submitShareFile() {
    const email  = document.getElementById('share-email-input')?.value?.trim();
    const file   = document.getElementById('share-file-select')?.value?.trim();
    const wsName = document.getElementById('share-ws-select')?.value?.trim();

    if (!email) { alert('Please enter an email address.'); return; }
    if (!file)  { alert('Please enter a file name.');      return; }

    shareFile(email, file, wsName);
    closeModal('modal-share-file');
    const emailInput = document.getElementById('share-email-input');
    if (emailInput) emailInput.value = '';
  }

  return { shareFile, renderSentFiles, renderReceivedFiles, submitShareFile };
})();

// ─── Global helpers ───────────────────────────────────────────────────────────

function openCreateWorkspaceModal() { WorkspaceManager.openCreateModal(); }

function openShareModal(wsId) {
  window._shareTargetWsId = wsId;
  const modal = document.getElementById('modal-share-file');
  if (modal) modal.style.display = 'flex';
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.style.display = 'none';
}

// Close modals on backdrop click
document.addEventListener('click', (e) => {
  if (e.target.classList.contains('modal-backdrop')) e.target.style.display = 'none';
});

// Escape key closes modals
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-backdrop[style*="flex"]').forEach(m => {
      m.style.display = 'none';
    });
  }
});

// ─── Exports ──────────────────────────────────────────────────────────────────

window.WorkspaceManager         = WorkspaceManager;
window.ShareManager             = ShareManager;
window.openCreateWorkspaceModal = openCreateWorkspaceModal;
window.openShareModal           = openShareModal;
window.closeModal               = closeModal;
