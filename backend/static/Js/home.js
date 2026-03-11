// Extracted from templates/home.html inline <script>.
// Keeping this as a single file first, then we’ll split into modules.

// ═══════════════════════════════════════════
// GLOBAL STATE
// ═══════════════════════════════════════════
let globalData      = null;
let currentChart    = null;
let corrChart       = null;
let dashboardItems  = [];
let workspaces      = JSON.parse(localStorage.getItem('dataviz_workspaces')) || [];
let currentWorkspace = null;

// ═══════════════════════════════════════════
// CODE PANEL
// ═══════════════════════════════════════════
function openCodePanel(runSim) {
    const panel    = document.getElementById('codePanel');
    const backdrop = document.getElementById('codePanelBackdrop');
    if (!panel || !backdrop) return;
    panel.classList.add('open');
    backdrop.classList.add('open');
    if (runSim) setTimeout(() => triggerFullSimulation(), 50);
}

function closeCodePanel() {
    const panel    = document.getElementById('codePanel');
    const backdrop = document.getElementById('codePanelBackdrop');
    if (!panel || !backdrop) return;
    panel.classList.remove('open');
    backdrop.classList.remove('open');
}

function setPhase(label, pct) {
    const el   = document.getElementById('simPhaseLabel');
    const fill = document.getElementById('simProgressFill');
    if (el)   el.textContent = label;
    if (fill) fill.style.width = pct + '%';
}

function addCodeLine(text, cls, container) {
    const el = document.createElement('div');
    el.className = 'code-line' + (cls ? ' ' + cls : '');
    el.textContent = text;
    container.appendChild(el);
    container.parentElement.scrollTop = container.parentElement.scrollHeight;
}

function triggerFullSimulation() {
    const box = document.getElementById('codePanelContent');
    if (!box) return;
    box.innerHTML = '';
    setPhase('// Initializing...', 0);
    if (globalData) {
        runRealDataSimulation(globalData, box);
    } else {
        runDemoSimulation(box);
    }
}

// ═══════════════════════════════════════════
// MODAL FUNCTIONS
// ═══════════════════════════════════════════
function showCreateWorkspaceModal() {
    document.getElementById('workspaceModal').classList.add('active');
}

function showDataSourceModal() {
    document.getElementById('dataSourceModal').classList.add('active');
}

function closeModal(modalId) {
    document.getElementById(modalId).classList.remove('active');
}

function createWorkspace() {
    const name = document.getElementById('wsName').value || 'Untitled';
    const desc = document.getElementById('wsDesc').value || '';

    const workspace = {
        id: Date.now(),
        name: name,
        description: desc,
        createdAt: new Date().toLocaleString(),
        created: new Date().toLocaleDateString(),
        lastActivity: 'Just now',
        status: 'active',
        tags: [],
        members: [],
        sharedFiles: [],
        messages: [],
        data: null
    };

    workspaces.push(workspace);
    localStorage.setItem('dataviz_workspaces', JSON.stringify(workspaces));
    document.getElementById('wsName').value = '';
    document.getElementById('wsDesc').value = '';
    closeModal('workspaceModal');
    renderWorkspaces();
    showToast('✅ Workspace created');
}

function renderWorkspaces() {
    const container = document.getElementById('workspacesContainer');
    if (!container) return;

    container.innerHTML = '';
    if (workspaces.length === 0) {
        container.innerHTML = `
            <div style="text-align:center; padding:60px 20px; color:var(--text-dim);">
                <div style="font-size:48px; margin-bottom:16px;">🗂️</div>
                <div style="font-size:16px; margin-bottom:8px; color:var(--text);">No Workspaces Yet</div>
                <div style="font-size:13px;">Create your first workspace to start collaborating and analyzing data.</div>
            </div>`;
        updateWorkspaceStats();
        return;
    }

    const statusColors = { active: '#34d399', paused: '#fb923c', archived: '#6b7280' };
    const statusLabels = { active: '● ACTIVE', paused: '⏸ PAUSED', archived: '📦 ARCHIVED' };

    workspaces.forEach(ws => {
        const card = document.createElement('div');
        card.className = 'card';
        card.style.cssText = 'margin-bottom:12px; transition:all 0.2s;';
        const filesCount   = ws.sharedFiles ? ws.sharedFiles.length : 0;
        const membersCount = ws.members     ? ws.members.length     : 0;
        const msgsCount    = ws.messages    ? ws.messages.length    : 0;
        const status       = ws.status      || 'active';
        const created      = ws.created     ? new Date(ws.created).toLocaleDateString() : 'Today';
        const lastActivity = ws.lastActivity || 'Just now';

        card.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:14px;">
                <div style="flex:1;">
                    <div style="display:flex; align-items:center; gap:10px; margin-bottom:6px;">
                        <h3 style="font-size:16px; margin:0;">${ws.name}</h3>
                        <span style="font-size:10px; color:${statusColors[status]}; font-family:var(--font-mono); background:rgba(0,229,255,0.07); padding:2px 8px; border-radius:4px;">${statusLabels[status]}</span>
                    </div>
                    <p style="color:var(--text-dim); font-size:13px; margin:0 0 8px 0;">${ws.description || 'No description'}</p>
                    <div style="display:flex; gap:16px; font-size:12px; color:var(--text-dim); font-family:var(--font-mono);">
                        <span>📁 ${filesCount} files</span>
                        <span>👥 ${membersCount} members</span>
                        <span>💬 ${msgsCount} messages</span>
                        <span>🕐 ${lastActivity}</span>
                        <span>📅 ${created}</span>
                    </div>
                </div>
                <div style="display:flex; flex-direction:column; gap:4px; align-items:flex-end;">
                    ${ws.tags ? ws.tags.map(t => `<span style="font-size:10px; background:rgba(0,229,255,0.1); color:var(--accent); padding:2px 8px; border-radius:3px; font-family:var(--font-mono);">#${t}</span>`).join('') : ''}
                </div>
            </div>
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button class="btn btn-primary btn-sm" onclick="openWorkspace(${ws.id})" style="flex:1; min-width:80px;">OPEN</button>
                <button class="btn btn-secondary btn-sm" onclick="openShareFileModal(${ws.id})" title="Share File">📤 Share</button>
                <button class="btn btn-secondary btn-sm" onclick="openReceivedFiles(${ws.id})" title="Received Files">📥 Files</button>
                <button class="btn btn-secondary btn-sm" onclick="openGroupChatForWs(${ws.id})" title="Group Chat" style="position:relative;">
                    💬 Chat
                    ${msgsCount > 0 ? `<span style="position:absolute; top:-4px; right:-4px; background:#ef4444; color:#fff; border-radius:50%; width:16px; height:16px; font-size:9px; display:flex; align-items:center; justify-content:center; font-family:var(--font-mono);">${msgsCount > 9 ? '9+' : msgsCount}</span>` : ''}
                </button>
                <button class="btn btn-secondary btn-sm" onclick="startVideoCallForWs(${ws.id})" title="Video Call">📹 Call</button>
                <button class="btn btn-outline btn-sm" onclick="deleteWorkspace(${ws.id})" title="Delete">🗑️</button>
            </div>
        `;
        container.appendChild(card);
    });
    updateWorkspaceStats();
}

function updateWorkspaceStats() {
    const totalFiles   = workspaces.reduce((a, ws) => a + (ws.sharedFiles ? ws.sharedFiles.length : 0), 0);
    const totalMembers = workspaces.reduce((a, ws) => a + (ws.members    ? ws.members.length    : 0), 0);
    const totalMsgs    = workspaces.reduce((a, ws) => a + (ws.messages   ? ws.messages.length   : 0), 0);
    const el = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };
    el('statWsCount',    workspaces.length);
    el('statFilesShared', totalFiles);
    el('statMembers',    totalMembers);
    el('statMsgs',       totalMsgs);
}

function openWorkspace(wsId) {
    currentWorkspace = workspaces.find(w => w.id === wsId);
    if (currentWorkspace) {
        currentWorkspace.lastActivity = 'Just now';
        localStorage.setItem('dataviz_workspaces', JSON.stringify(workspaces));
        document.getElementById('currentWorkspace').textContent = currentWorkspace.name;
        showToast(`📂 Opened: ${currentWorkspace.name}`);
        showSection('upload');
    }
}

function deleteWorkspace(wsId) {
    const ws = workspaces.find(w => w.id === wsId);
    if (!ws) return;
    if (confirm(`Move "${ws.name}" to Recycle Bin?`)) {
        ws.deletedAt        = new Date().toLocaleString();
        ws.deletedTimestamp = Date.now();
        recycleBin.push(ws);
        workspaces = workspaces.filter(w => w.id !== wsId);
        localStorage.setItem('dataviz_workspaces', JSON.stringify(workspaces));
        localStorage.setItem('dataviz_recycleBin', JSON.stringify(recycleBin));
        renderWorkspaces();
        updateRecycleBadge();
        showToast('🗑️ Moved to Recycle Bin');
    }
}

// ═══════════════════════════════════════════
// RECYCLE BIN
// ═══════════════════════════════════════════
let recycleBin     = JSON.parse(localStorage.getItem('dataviz_recycleBin')) || [];
let recycleBinOpen = false;

function updateRecycleBadge() {
    const badge = document.getElementById('recycleBadge');
    if (!badge) return;
    if (recycleBin.length > 0) {
        badge.style.display = 'flex';
        badge.textContent   = recycleBin.length;
    } else {
        badge.style.display = 'none';
    }
}

function toggleRecycleBin() {
    recycleBinOpen = !recycleBinOpen;
    const section = document.getElementById('recycleBinSection');
    const btn     = document.getElementById('recycleBinBtn');
    if (!section) return;
    if (recycleBinOpen) {
        section.style.display = 'block';
        if (btn) btn.style.background = 'rgba(239,68,68,0.15)';
        renderRecycleBin();
    } else {
        section.style.display = 'none';
        if (btn) btn.style.background = '';
    }
}

function renderRecycleBin() {
    const container = document.getElementById('recycleBinContainer');
    if (!container) return;
    if (recycleBin.length === 0) {
        container.innerHTML = `
            <div style="text-align:center; padding:40px; color:var(--text-dim);">
                <div style="font-size:40px; margin-bottom:10px; opacity:0.4;">🗑️</div>
                <div style="font-size:13px;">Recycle Bin is empty</div>
            </div>`;
        return;
    }
    container.innerHTML = recycleBin.map(ws => {
        const daysLeft   = Math.max(0, 30 - Math.floor((Date.now() - ws.deletedTimestamp) / 86400000));
        const filesCount = ws.sharedFiles ? ws.sharedFiles.length : 0;
        const msgsCount  = ws.messages    ? ws.messages.length    : 0;
        return `
        <div style="display:flex; align-items:center; gap:14px; padding:14px 16px; background:var(--surface2); border:1px solid var(--border); border-left:3px solid #ef4444; border-radius:8px; margin-bottom:8px; opacity:0.85;">
            <div style="font-size:28px; opacity:0.5;">🗂️</div>
            <div style="flex:1;">
                <div style="font-size:14px; font-weight:600; color:var(--text); margin-bottom:3px; text-decoration:line-through; opacity:0.7;">${ws.name}</div>
                <div style="font-size:11px; color:var(--text-dim);">${ws.description || 'No description'}</div>
                <div style="display:flex; gap:14px; font-size:11px; color:var(--text-dim); font-family:var(--font-mono); margin-top:5px;">
                    <span>📁 ${filesCount} files</span>
                    <span>💬 ${msgsCount} msgs</span>
                    <span>🗑️ Deleted: ${ws.deletedAt}</span>
                    <span style="color:${daysLeft < 5 ? '#ef4444' : '#fb923c'};">⏳ ${daysLeft}d left</span>
                </div>
            </div>
            <div style="display:flex; gap:8px;">
                <button class="btn btn-secondary btn-sm" onclick="restoreWorkspace(${ws.id})">♻️ Restore</button>
                <button class="btn btn-outline btn-sm" onclick="permanentlyDelete(${ws.id})" style="color:#ef4444; border-color:#ef4444;">✕ Delete</button>
            </div>
        </div>`;
    }).join('');
}

function restoreWorkspace(wsId) {
    const ws = recycleBin.find(w => w.id === wsId);
    if (!ws) return;
    delete ws.deletedAt;
    delete ws.deletedTimestamp;
    ws.lastActivity = 'Just now (Restored)';
    workspaces.push(ws);
    recycleBin = recycleBin.filter(w => w.id !== wsId);
    localStorage.setItem('dataviz_workspaces', JSON.stringify(workspaces));
    localStorage.setItem('dataviz_recycleBin', JSON.stringify(recycleBin));
    renderWorkspaces();
    renderRecycleBin();
    updateRecycleBadge();
    showToast('♻️ Workspace restored!');
    showNotification('♻️ Restored', `"${ws.name}" has been restored`);
}

function permanentlyDelete(wsId) {
    const ws = recycleBin.find(w => w.id === wsId);
    if (!ws) return;
    if (confirm(`Permanently delete "${ws.name}"? This CANNOT be undone.`)) {
        recycleBin = recycleBin.filter(w => w.id !== wsId);
        localStorage.setItem('dataviz_recycleBin', JSON.stringify(recycleBin));
        renderRecycleBin();
        updateRecycleBadge();
        showToast('❌ Permanently deleted');
    }
}

function emptyRecycleBin() {
    if (recycleBin.length === 0) { showToast('Recycle Bin is already empty'); return; }
    if (confirm(`Permanently delete all ${recycleBin.length} workspace(s)? This CANNOT be undone.`)) {
        recycleBin = [];
        localStorage.setItem('dataviz_recycleBin', JSON.stringify(recycleBin));
        renderRecycleBin();
        updateRecycleBadge();
        showToast('🗑️ Recycle Bin emptied');
    }
}

// ═══════════════════════════════════════════
// SHARE FILE SYSTEM
// ═══════════════════════════════════════════
let shareTargetWsId  = null;
let shareSelectedFile = null;

function openShareFileModal(wsId) {
    shareTargetWsId   = wsId;
    shareSelectedFile = null;
    document.getElementById('shareFilePreview').style.display = 'none';
    document.getElementById('shareRecipients').value = '';
    document.getElementById('shareMessage').value    = '';
    document.getElementById('shareFileModal').classList.add('active');
}

function handleShareFileSelect(event) {
    const file = event.target.files[0];
    if (!file) return;
    shareSelectedFile = file;
    const preview = document.getElementById('shareFilePreview');
    preview.style.display = 'block';
    preview.innerHTML = `
        <div style="display:flex; align-items:center; gap:10px;">
            <span style="font-size:24px;">${getFileEmoji(file.name)}</span>
            <div>
                <div style="color:var(--text); font-weight:600;">${file.name}</div>
                <div style="color:var(--text-dim); font-size:11px;">${(file.size / 1024).toFixed(1)} KB · ${file.type || 'Unknown type'}</div>
            </div>
            <span style="margin-left:auto; color:#34d399;">✓ Ready</span>
        </div>`;
}

function getFileEmoji(name) {
    const ext = name.split('.').pop().toLowerCase();
    const map = { csv:'📊', xlsx:'📊', xls:'📊', pdf:'📄', png:'🖼️', jpg:'🖼️', jpeg:'🖼️', txt:'📝', json:'🗂️', xml:'🗂️', zip:'📦' };
    return map[ext] || '📁';
}

function sendSharedFile() {
    if (!shareSelectedFile) { showToast('⚠️ Please select a file first'); return; }
    const recipients = document.getElementById('shareRecipients').value.trim();
    if (!recipients)  { showToast('⚠️ Add at least one recipient'); return; }
    const message    = document.getElementById('shareMessage').value.trim();
    const permission = document.getElementById('sharePermission').value;

    const fileRecord = {
        id: Date.now(),
        name: shareSelectedFile.name,
        size: shareSelectedFile.size,
        type: shareSelectedFile.type,
        sentAt: new Date().toLocaleString(),
        recipients, message, permission, direction: 'sent'
    };

    if (shareTargetWsId !== null) {
        const ws = workspaces.find(w => w.id === shareTargetWsId);
        if (ws) {
            if (!ws.sharedFiles) ws.sharedFiles = [];
            ws.sharedFiles.push(fileRecord);
            ws.lastActivity = 'Just now';
            localStorage.setItem('dataviz_workspaces', JSON.stringify(workspaces));
            renderWorkspaces();
        }
    }

    // Simulate receiving a file back after 3 seconds (demo)
    setTimeout(() => {
        const received = { ...fileRecord, id: Date.now(), direction: 'received', sentAt: new Date().toLocaleString(), recipients: 'You', message: 'Here is the processed file!' };
        const ws = workspaces.find(w => w.id === shareTargetWsId);
        if (ws) {
            if (!ws.sharedFiles) ws.sharedFiles = [];
            ws.sharedFiles.push(received);
            localStorage.setItem('dataviz_workspaces', JSON.stringify(workspaces));
        }
        showNotification('📥 File Received', `${recipients} sent you a file: ${shareSelectedFile.name}`);
    }, 3000);

    closeModal('shareFileModal');
    showToast(`📤 File shared with ${recipients}`);
    showNotification('📤 File Sent', `${shareSelectedFile.name} shared with ${recipients}`);
}

function openReceivedFiles(wsId) {
    const ws    = workspaces.find(w => w.id === wsId);
    const list  = document.getElementById('receivedFilesList');
    const files = ws ? (ws.sharedFiles || []) : [];
    if (files.length === 0) {
        list.innerHTML = '<div style="text-align:center; padding:40px; color:var(--text-dim);">No files shared yet in this workspace.</div>';
    } else {
        list.innerHTML = files.map(f => `
            <div style="display:flex; align-items:center; gap:12px; padding:12px; border-bottom:1px solid var(--border); ${f.direction === 'received' ? 'background:rgba(0,229,255,0.03)' : ''}">
                <span style="font-size:28px;">${getFileEmoji(f.name)}</span>
                <div style="flex:1;">
                    <div style="font-size:13px; font-weight:600;">${f.name}</div>
                    <div style="font-size:11px; color:var(--text-dim);">${f.direction === 'sent' ? '📤 Sent to' : '📥 From'}: ${f.recipients} · ${f.sentAt}</div>
                    ${f.message ? `<div style="font-size:11px; color:var(--text-dim); font-style:italic;">"${f.message}"</div>` : ''}
                </div>
                <div style="display:flex; flex-direction:column; gap:4px; align-items:flex-end;">
                    <span style="font-size:10px; color:${f.direction === 'received' ? '#34d399' : '#a78bfa'}; font-family:var(--font-mono);">${f.direction.toUpperCase()}</span>
                    <span style="font-size:10px; background:rgba(0,229,255,0.1); color:var(--accent); padding:2px 6px; border-radius:3px;">${f.permission}</span>
                    ${f.direction === 'received' ? `<button class="btn btn-primary btn-sm" onclick="downloadSimulated('${f.name}')" style="font-size:10px; padding:3px 8px;">⬇ Download</button>` : ''}
                </div>
            </div>`).join('');
    }
    document.getElementById('receivedFilesModal').classList.add('active');
}

function downloadSimulated(name) { showToast(`⬇️ Downloading: ${name}`); }

// ... (rest of extracted code will be appended in follow-up patches)

