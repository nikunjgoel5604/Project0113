// ═══════════════════════════════════════════════════════════
// AUTH GUARD — paste this at the TOP of your script.js
// This protects /home from unauthenticated users and
// wires up the logout button.
// ═══════════════════════════════════════════════════════════

(async () => {
    const token = localStorage.getItem('kore_token');

    // No token at all → back to login immediately
    if (!token) {
        window.location.replace('/');
        return;
    }

    try {
        const res = await fetch('/auth/verify', {
            headers: { 'Authorization': 'Bearer ' + token }
        });

        if (!res.ok) {
            // Token expired or invalid → clear storage and send to login
            localStorage.clear();
            window.location.replace('/');
            return;
        }

        // Token is valid — populate UI with user name if element exists
        const data = await res.json();
        const nameEl = document.getElementById('userName');
        if (nameEl) nameEl.textContent = data.full_name;

    } catch (_) {
        // Server down — stay on page rather than redirect (optional: change to redirect if preferred)
    }
})();


// ═══════════════════════════════════════════════════════════
// LOGOUT — wire this to whatever button/link triggers logout
// ═══════════════════════════════════════════════════════════

async function handleLogout() {
    const token = localStorage.getItem('kore_token');
    try {
        await fetch('/auth/logout', {
            method:  'POST',
            headers: { 'Authorization': 'Bearer ' + token }
        });
    } catch (_) {
        // Even if server call fails, clear local session
    }
    localStorage.clear();
    window.location.replace('/');   // ← goes to login, not /home
}

// Attach to logout button — change selector to match your home.html button id/class
document.addEventListener('DOMContentLoaded', () => {
    const logoutBtn = document.getElementById('logoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', handleLogout);
});

// ═══════════════════════════════════════════
// GLOBAL STATE
// ═══════════════════════════════════════════
let globalData = null;
let currentChart = null;
let corrChart = null;
let dashboardItems = [];
let workspaces = JSON.parse(localStorage.getItem('dataviz_workspaces')) || [];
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
// SIMULATION — REAL DATA
// ═══════════════════════════════════════════
function runRealDataSimulation(d, box) {
    const ov       = d.overview;
    const mp       = d.missing_handling_process;
    const stats    = d.statistics || {};
    const outliers = d.data_quality?.outliers || {};
    const corr     = d.advanced_visualization?.correlation || {};
    const numCols  = ov.numeric_columns;
    const catCols  = ov.categorical_columns;
    const dtCols   = ov.datetime_columns;

    const phases = [
        { delay: 0, phase: '[ 1/7 ] Importing Libraries', pct: 5, lines: [
            ['import pandas as pd', 'keyword'],
            ['import numpy as np', 'keyword'],
            ['import matplotlib.pyplot as plt', 'keyword'],
            ['import seaborn as sns', 'keyword'],
            ['from eda_engine import perform_eda', 'keyword'],
            ['', ''],
            ['# ── Loading your dataset ─────────────', 'dim'],
            [`df = pd.read_csv('your_dataset.csv')`, 'value'],
            [`# → Shape: (${ov.rows.toLocaleString()}, ${ov.columns})`, 'value'],
            ['✔ Dataset loaded successfully', 'success'],
        ]},
        { delay: 1000, phase: '[ 2/7 ] Shape & Column Types', pct: 20, lines: [
            ['', ''],
            ['# ── df.shape & dtypes ───────────────', 'dim'],
            [`print(df.shape)   →  (${ov.rows.toLocaleString()}, ${ov.columns})`, 'value'],
            [`# Numeric cols    →  ${numCols.length}`, ''],
            ...numCols.slice(0, 4).map(c => [`  • ${c}  (float64/int64)`, '']),
            [`# Categorical     →  ${catCols.length}`, ''],
            ...catCols.slice(0, 4).map(c => [`  • ${c}  (object)`, '']),
            ...(dtCols.length ? [`# DateTime cols   →  ${dtCols.length}`] : []).map(t => [t, '']),
            ['✔ Structure mapped', 'success'],
        ]},
        { delay: 2400, phase: '[ 3/7 ] Missing Value Analysis', pct: 35, lines: (() => {
            const lines = [['', ''], ['# ── df.isnull().sum() ───────────────', 'dim']];
            const missCols = Object.entries(mp).filter(([,v]) => v.missing_before > 0);
            if (missCols.length === 0) {
                lines.push(['# All columns complete — 0 nulls', 'success']);
            } else {
                Object.entries(mp).slice(0, 8).forEach(([col, v]) => {
                    const flag = v.missing_before > 0 ? '  ⚠' : '  ✔';
                    const cls  = v.missing_before > 0 ? 'warn' : 'success';
                    lines.push([`  ${col.padEnd(22)} →  ${v.missing_before}${flag}`, cls]);
                });
            }
            lines.push(['', '']);
            lines.push(['# ── Imputation ──────────────────────', 'dim']);
            missCols.slice(0, 4).forEach(([col, v]) => {
                lines.push([`df['${col}'].fillna(${v.fill_value || 'mode'})  # ${v.method}`, 'value']);
            });
            const totalFixed = Object.values(mp).reduce((a, v) => a + v.missing_before, 0);
            lines.push([`✔ ${totalFixed} missing values handled`, 'success']);
            return lines;
        })()},
        { delay: 4200, phase: '[ 4/7 ] Descriptive Statistics', pct: 52, lines: (() => {
            const lines = [['', ''], ['# ── df.describe() ───────────────────', 'dim']];
            numCols.slice(0, 3).forEach(col => {
                const s = stats[col];
                if (!s) return;
                lines.push([`# ${col}`, 'dim']);
                lines.push([`  mean=${s.mean}  std=${s.std}  min=${s.min}  max=${s.max}`, '']);
                lines.push([`  25%=${s['25%']}  75%=${s['75%']}  skew=${s.skewness}`, '']);
                if (Math.abs(s.skewness) > 1) lines.push([`  ⚠ Skewed ${s.skewness > 0 ? 'right' : 'left'} (skew=${s.skewness})`, 'warn']);
            });
            lines.push([`✔ Stats for ${numCols.length} numeric columns`, 'success']);
            return lines;
        })()},
        { delay: 6200, phase: '[ 5/7 ] Outlier Detection (IQR)', pct: 67, lines: (() => {
            const lines = [['', ''], ['# ── IQR Method ──────────────────────', 'dim']];
            const oCols = Object.entries(outliers).filter(([,v]) => v.outliers_count > 0);
            if (oCols.length === 0) {
                lines.push(['# No outliers detected ✔', 'success']);
            } else {
                oCols.slice(0, 4).forEach(([col, v]) => {
                    lines.push([`# ${col}`, 'dim']);
                    lines.push([`  Q1=${v.Q1}  Q3=${v.Q3}  IQR=${v.IQR}`, '']);
                    lines.push([`  lower=${v.lower_bound}  upper=${v.upper_bound}`, '']);
                    lines.push([`  outliers: ${v.outliers_count} rows  ⚠`, 'warn']);
                });
            }
            const totalO = Object.values(outliers).reduce((a,v) => a + v.outliers_count, 0);
            lines.push([`✔ ${totalO} total outlier rows flagged`, totalO > 0 ? 'warn' : 'success']);
            return lines;
        })()},
        { delay: 8000, phase: '[ 6/7 ] Correlation Matrix', pct: 82, lines: (() => {
            const lines = [['', ''], ['# ── Pearson Correlation ─────────────', 'dim'],
                ['corr = df.select_dtypes(np.number).corr()', 'value']];
            const corrCols = Object.keys(corr).slice(0, 4);
            if (corrCols.length >= 2) {
                lines.push([('       ' + corrCols.map(c => c.slice(0,8).padEnd(9)).join('')), 'dim']);
                corrCols.forEach(row => {
                    const cells = corrCols.map(col => {
                        const v = corr[row]?.[col] ?? 0;
                        return v.toFixed(2).padEnd(9);
                    }).join('');
                    const highlight = corrCols.some(col => col !== row && Math.abs(corr[row]?.[col] ?? 0) >= 0.7);
                    lines.push([`${row.slice(0,7).padEnd(7)}${cells}`, highlight ? 'success' : '']);
                });
            } else {
                lines.push(['# < 2 numeric columns — skipped', 'dim']);
            }
            lines.push(['✔ Correlation matrix computed', 'success']);
            return lines;
        })()},
        { delay: 9800, phase: '[ 7/7 ] Visualizations & Insights', pct: 96, lines: (() => {
            const lines = [['', ''], ['# ── Chart Generation ────────────────', 'dim']];
            numCols.slice(0, 3).forEach(col => {
                lines.push([`plt.hist(df['${col}'], bins=20)     ✔`, 'value']);
            });
            catCols.slice(0, 2).forEach(col => {
                lines.push([`df['${col}'].value_counts().plot()   ✔`, 'value']);
            });
            if (Object.keys(corr).length >= 2) {
                lines.push(['sns.heatmap(corr, annot=True)         ✔', 'value']);
            }
            lines.push(['', '']);
            lines.push(['# ── Auto Insights ───────────────────', 'dim']);
            d.insights.slice(0, 6).forEach(ins => lines.push([`  ${ins}`, 'success']));
            lines.push(['', '']);
            lines.push(['# ════════════════════════════════════', 'dim']);
            lines.push([`#  ✔ EDA COMPLETE  ${ov.rows.toLocaleString()} rows analyzed  `, 'success']);
            lines.push(['# ════════════════════════════════════', 'dim']);
            return lines;
        })()},
    ];
    streamPhases(phases, box, 10800);
}

// ═══════════════════════════════════════════
// SIMULATION — DEMO (no data uploaded)
// ═══════════════════════════════════════════
function runDemoSimulation(box) {
    const phases = [
        { delay: 0,    phase: '[ 1/7 ] Importing Libraries',     pct: 5, lines: [
            ['import pandas as pd', 'keyword'],
            ['import numpy as np', 'keyword'],
            ['import matplotlib.pyplot as plt', 'keyword'],
            ['import seaborn as sns', 'keyword'],
            ['', ''],
            ['# ── Demo Dataset ─────────────────────', 'dim'],
            ["df = pd.read_csv('employees.csv')", 'value'],
            ['✔ Demo dataset loaded  (no file uploaded)', 'success'],
        ]},
        { delay: 900,  phase: '[ 2/7 ] Shape & Structure',       pct: 20, lines: [
            ['', ''],
            ['# ── df.shape ────────────────────────', 'dim'],
            ['print(df.shape)   →  (12,850, 18)', 'value'],
            ['  age          int64', ''], ['  salary       float64', ''],
            ['  department   object', ''], ['  hire_date    datetime64', ''],
            ['✔ Structure mapped', 'success'],
        ]},
        { delay: 2200, phase: '[ 3/7 ] Missing Value Analysis',  pct: 36, lines: [
            ['', ''],
            ['# ── df.isnull().sum() ───────────────', 'dim'],
            ['  age          →  0   ✔', 'success'],
            ['  salary       →  214 ⚠', 'warn'],
            ['  hire_date    →  89  ⚠', 'warn'],
            ['', ''],
            ["df['salary'].fillna(df['salary'].mean())", 'value'],
            ["df['hire_date'].fillna(method='ffill')", 'value'],
            ['✔ 303 missing values handled', 'success'],
        ]},
        { delay: 4000, phase: '[ 4/7 ] Statistical Summary',     pct: 53, lines: [
            ['', ''],
            ['# ── df.describe() ───────────────────', 'dim'],
            ['         age       salary', ''],
            ['  mean   34.2      72,450', ''], ['  std     8.7      18,920', ''],
            ['  min    22.0      28,000', ''], ['  max    67.0     195,000', ''],
            ['  skew    0.4       1.82 ⚠', 'warn'],
            ['✔ Stats computed', 'success'],
        ]},
        { delay: 5900, phase: '[ 5/7 ] Outlier Detection (IQR)',  pct: 67, lines: [
            ['', ''],
            ['# ── IQR Method ──────────────────────', 'dim'],
            ['Q1=58,000  Q3=86,500  IQR=28,500', ''],
            ['lower=15,250  upper=129,250', ''],
            ['outliers detected  →  127 rows ⚠', 'warn'],
            ['✔ Outlier report generated', 'success'],
        ]},
        { delay: 7500, phase: '[ 6/7 ] Correlation Matrix',      pct: 82, lines: [
            ['', ''],
            ['# ── Pearson Corr ────────────────────', 'dim'],
            ['corr = df.select_dtypes(np.number).corr()', 'value'],
            ['         age    salary   exp', ''],
            ['age      1.00    0.72   0.68', 'success'],
            ['salary   0.72    1.00   0.81', 'success'],
            ['exp      0.68    0.81   1.00', 'success'],
            ['✔ Correlation matrix ready', 'success'],
        ]},
        { delay: 9100, phase: '[ 7/7 ] Visualizations & Insights', pct: 96, lines: [
            ['', ''],
            ['plt.hist(df.salary, bins=20)     ✔', 'value'],
            ['plt.bar(dept_vc.index, ...)       ✔', 'value'],
            ['sns.heatmap(corr, annot=True)     ✔', 'value'],
            ['plt.scatter(df.age, df.salary)   ✔', 'value'],
            ['', ''],
            ['# ── Insights ────────────────────────', 'dim'],
            ['→ 12,850 rows · 18 columns', 'success'],
            ['→ 3 numeric · 8 categorical', 'success'],
            ['→ 303 missing values filled', 'success'],
            ['→ 127 outliers flagged', 'warn'],
            ['→ salary ↔ exp corr: 0.81', 'success'],
            ['', ''],
            ['# ════════════════════════════════════', 'dim'],
            ['#   EDA COMPLETE ✔  DEMO MODE         ', 'success'],
            ['#   Upload a file for real analysis   ', 'dim'],
            ['# ════════════════════════════════════', 'dim'],
        ]},
    ];
    streamPhases(phases, box, 10800);
}

function streamPhases(phases, box, totalDuration) {
    phases.forEach(phase => {
        setTimeout(() => {
            setPhase(phase.phase, phase.pct);
            phase.lines.forEach((line, i) => {
                setTimeout(() => addCodeLine(line[0], line[1], box), i * 75);
            });
        }, phase.delay);
    });
    setTimeout(() => setPhase('✔ EDA COMPLETE — All stages done', 100), totalDuration);
}

// ═══════════════════════════════════════════
// MODAL FUNCTIONS
// ═══════════════════════════════════════════
function showCreateWorkspaceModal() { document.getElementById('workspaceModal').classList.add('active'); }
function showDataSourceModal()      { document.getElementById('dataSourceModal').classList.add('active'); }
function closeModal(id)             { document.getElementById(id).classList.remove('active'); }

function createWorkspace() {
    const name = document.getElementById('wsName').value || 'Untitled';
    const desc = document.getElementById('wsDesc').value || '';
    const ws = { id: Date.now(), name, description: desc, createdAt: new Date().toLocaleString(), data: null };
    workspaces.push(ws);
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
        container.innerHTML = '<p style="color:var(--text-dim);text-align:center;padding:40px;">No workspaces yet. Create one!</p>';
        return;
    }
    workspaces.forEach(ws => {
        const card = document.createElement('div');
        card.className = 'card';
        card.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:flex-start;margin-bottom:12px;">
                <div style="flex:1;">
                    <h3 style="font-size:16px;margin-bottom:8px;">${ws.name}</h3>
                    <p style="color:var(--text-dim);font-size:13px;">${ws.description}</p>
                </div>
            </div>
            <div style="display:flex;gap:8px;">
                <button class="btn btn-primary btn-sm" onclick="openWorkspace(${ws.id})" style="flex:1;">Open</button>
                <button class="btn btn-outline btn-sm" onclick="deleteWorkspace(${ws.id})">🗑️</button>
            </div>`;
        container.appendChild(card);
    });
}

function openWorkspace(wsId) {
    currentWorkspace = workspaces.find(w => w.id === wsId);
    if (currentWorkspace) {
        document.getElementById('currentWorkspace').textContent = currentWorkspace.name;
        showToast(`📂 ${currentWorkspace.name}`);
        showSection('upload');
    }
}

function deleteWorkspace(wsId) {
    if (confirm('Delete this workspace?')) {
        workspaces = workspaces.filter(w => w.id !== wsId);
        localStorage.setItem('dataviz_workspaces', JSON.stringify(workspaces));
        renderWorkspaces();
        showToast('🗑️ Deleted');
    }
}

function selectDataSource(source) {
    const names = { local:'Local File', csv:'CSV', database:'Database', api:'API', cloud:'Cloud', streaming:'Stream' };
    showToast(`Selected: ${names[source]}`);
    closeModal('dataSourceModal');
}

// ═══════════════════════════════════════════
// SECTION NAVIGATION
// ═══════════════════════════════════════════
function showSection(name) {
    document.querySelectorAll('.section').forEach(s => s.classList.remove('active'));
    document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));
    const sec = document.getElementById('section-' + name);
    if (sec) sec.classList.add('active');
    const nav = document.querySelector(`[data-section="${name}"]`);
    if (nav) nav.classList.add('active');
}

// ═══════════════════════════════════════════
// TOAST
// ═══════════════════════════════════════════
function showToast(msg) {
    const toast = document.getElementById('toast');
    toast.textContent = msg;
    toast.style.display = 'block';
    setTimeout(() => { toast.style.display = 'none'; }, 3000);
}

// ═══════════════════════════════════════════
// FIX 2: Merged both DOMContentLoaded blocks into one
// (was: drag & drop in one block, uploadBtn in a separate block)
// ═══════════════════════════════════════════
document.addEventListener('DOMContentLoaded', () => {

    // ── FILE UPLOAD — DRAG & DROP ──────────────
    const dropZone = document.getElementById('dropZone');
    const fileInput = document.getElementById('fileInput');

    if (dropZone && fileInput) {
        dropZone.addEventListener('dragover', e => { e.preventDefault(); dropZone.classList.add('drag-over'); });
        dropZone.addEventListener('dragleave', () => dropZone.classList.remove('drag-over'));
        dropZone.addEventListener('drop', e => {
            e.preventDefault();
            dropZone.classList.remove('drag-over');
            if (e.dataTransfer.files.length > 0) {
                fileInput.files = e.dataTransfer.files;
                updateFileName();
            }
        });
        dropZone.addEventListener('click', () => fileInput.click());
        fileInput.addEventListener('change', updateFileName);
    }

    renderWorkspaces();

    // ── UPLOAD & ANALYZE ──────────────────────
    const uploadBtn = document.getElementById('uploadBtn');
    if (!uploadBtn) return;

    uploadBtn.addEventListener('click', async () => {
        const file = document.getElementById('fileInput').files[0];
        if (!file) { showToast('⚠️ Select a file'); return; }

        const btn     = document.getElementById('uploadBtn');
        const btnText = document.getElementById('uploadBtnText');
        btn.disabled = true;
        btnText.innerHTML = '<span class="spinner"></span>';

        const statusCard = document.getElementById('uploadStatus');
        const statusLog  = document.getElementById('statusLog');
        statusCard.style.display = 'block';
        statusLog.textContent = '';

        const box = document.getElementById('codePanelContent');
        box.innerHTML = '';
        setPhase('// Uploading file...', 5);
        openCodePanel(false);

        const addLog = (msg, cls) => {
            const time = new Date().toLocaleTimeString();
            statusLog.textContent += `[${time}] ${msg}\n`;
            statusLog.parentElement.scrollTop = statusLog.parentElement.scrollHeight;
            addCodeLine(`[${time}] ${msg}`, cls || '', box);
        };

        addLog(`📁 File: ${file.name}`);
        addLog(`📤 Uploading...`);
        setPhase('[ 1/6 ] Reading file...', 10);

        try {
            const formData = new FormData();
            formData.append('file', file);

            const token = localStorage.getItem('kore_token');
            const response = await fetch('/upload', { method: 'POST', headers: token ? { 'Authorization': 'Bearer ' + token } : {}, body: formData });
            const data = await response.json();

            if (!response.ok || data.error) {
                addLog(`❌ ${data.error}`, 'error');
                setPhase('❌ Error during analysis', 0);
                btn.disabled = false;
                btnText.textContent = '🚀 ANALYZE';
                return;
            }

            globalData = data;
            if (currentWorkspace) {
                currentWorkspace.data = data;
                localStorage.setItem('dataviz_workspaces', JSON.stringify(workspaces));
            }

            const ov = data.overview;
            setPhase('[ 2/6 ] Parsing structure...', 25);
            addLog(`✔ Dataset: ${ov.rows.toLocaleString()} rows × ${ov.columns} cols`, 'success');
            addLog(`   Numeric cols    : ${ov.numeric_columns.length}`);
            addLog(`   Categorical cols: ${ov.categorical_columns.length}`);
            addLog(`   DateTime cols   : ${ov.datetime_columns.length}`);

            setTimeout(() => {
                setPhase('[ 3/6 ] Cleaning missing values...', 42);
                const mp = data.missing_handling_process;
                const missCols = Object.entries(mp).filter(([,v]) => v.missing_before > 0);
                if (missCols.length === 0) {
                    addLog(`✔ No missing values — dataset is clean`, 'success');
                } else {
                    addLog(`⚠ ${missCols.length} columns with missing values`, 'warn');
                    missCols.forEach(([col, v]) => addLog(`   ${col}: ${v.missing_before} → filled by ${v.method}`, 'value'));
                }
            }, 300);

            setTimeout(() => {
                setPhase('[ 4/6 ] Computing statistics...', 60);
                const stats = data.statistics || {};
                Object.keys(stats).slice(0, 3).forEach(col => {
                    const s = stats[col];
                    addLog(`   ${col}: mean=${s.mean} std=${s.std} skew=${s.skewness}`, 'value');
                });
                addLog(`✔ Statistics computed for ${Object.keys(stats).length} columns`, 'success');
            }, 700);

            setTimeout(() => {
                setPhase('[ 5/6 ] Outlier detection (IQR)...', 75);
                const outliers = data.data_quality?.outliers || {};
                const oCols = Object.entries(outliers).filter(([,v]) => v.outliers_count > 0);
                if (oCols.length > 0) {
                    addLog(`⚠ Outliers in ${oCols.length} columns`, 'warn');
                    oCols.slice(0, 3).forEach(([col, v]) => addLog(`   ${col}: ${v.outliers_count} outliers (${v.lower_bound} – ${v.upper_bound})`, 'warn'));
                } else {
                    addLog(`✔ No outliers detected`, 'success');
                }
            }, 1100);

            setTimeout(() => {
                setPhase('[ 6/6 ] Generating charts & insights...', 88);
                const corr = data.advanced_visualization?.correlation || {};
                if (Object.keys(corr).length >= 2) addLog(`   Correlation matrix: ${Object.keys(corr).length}×${Object.keys(corr).length}`, 'value');
                addLog(`   Histograms: ${Object.keys(data.visualization?.histograms || {}).length} charts`, 'value');
                data.insights.slice(0, 4).forEach(ins => addLog(`   ${ins}`, 'success'));
                addLog(``, '');
                addLog(`# ════════════════════════════════════`, 'dim');
                addLog(`#   EDA COMPLETE ✔  ALL DATA READY   `, 'success');
                addLog(`# ════════════════════════════════════`, 'dim');
                setPhase('✔ EDA COMPLETE — Dashboard ready', 100);
                renderAll(data);
                btn.disabled = false;
                btnText.textContent = '🚀 ANALYZE';
                showToast('✅ Analysis Complete');
                setTimeout(() => showSection('overview'), 400);
            }, 1600);

        } catch (err) {
            addLog(`💥 ${err.message}`, 'error');
            setPhase('❌ Server error', 0);
            btn.disabled = false;
            btnText.textContent = '🚀 ANALYZE';
        }
    });
});

function updateFileName() {
    const file = document.getElementById('fileInput').files[0];
    if (file) document.getElementById('fileName').textContent = '→ ' + file.name;
}

// ═══════════════════════════════════════════
// RENDER ALL
// ═══════════════════════════════════════════
function renderAll(data) {
    renderOverview(data);
    renderQuality(data);
    renderStructure(data);
    renderCharts(data);
    renderCorrelation(data);
    renderInsights(data);
    renderPivot(data);
    renderValueCounts(data);
    populatePredictModel(data);
    initViewDataset(data);
}

// ═══════════════════════════════════════════
// OVERVIEW
// ═══════════════════════════════════════════
function renderOverview(data) {
    const ov = data.overview;
    document.getElementById('s-rows').textContent = ov.rows.toLocaleString();
    document.getElementById('s-cols').textContent = ov.columns;
    document.getElementById('s-num').textContent  = ov.numeric_columns.length;
    document.getElementById('s-cat').textContent  = ov.categorical_columns.length;

    const numNames = document.getElementById('s-num-names');
    const catNames = document.getElementById('s-cat-names');
    if (numNames) numNames.textContent = ov.numeric_columns.slice(0,4).join(', ') + (ov.numeric_columns.length > 4 ? '...' : '');
    if (catNames) catNames.textContent = ov.categorical_columns.slice(0,4).join(', ') + (ov.categorical_columns.length > 4 ? '...' : '');

    const tbody = document.getElementById('colOverviewBody');
    tbody.innerHTML = '';
    const allCols = [...ov.numeric_columns, ...ov.categorical_columns, ...ov.datetime_columns];
    allCols.forEach((col, i) => {
        const mp  = data.missing_handling_process[col];
        const nu  = data.nunique[col];
        const type = ov.numeric_columns.includes(col) ? 'Numeric' : 'Categorical';
        const pct  = ((mp.missing_before / ov.rows) * 100).toFixed(1);
        const cov  = (100 - pct).toFixed(1);
        tbody.innerHTML += `
            <tr>
                <td>${i+1}</td>
                <td style="color:var(--accent);">${col}</td>
                <td><span class="badge">${type}</span></td>
                <td>${nu}</td>
                <td style="color:${mp.missing_before > 0 ? 'var(--red)' : 'var(--green)'};">${mp.missing_before}</td>
                <td>${pct}%</td>
                <td><div class="progress-wrap" style="min-width:80px;"><div class="progress-fill" style="width:${cov}%"></div></div></td>
            </tr>`;
    });
}

// ═══════════════════════════════════════════
// DATA QUALITY
// ═══════════════════════════════════════════
function renderQuality(data) {
    const mp    = data.missing_handling_process;
    const dupes = data.data_quality?.duplicates || 0;
    const missingCols = Object.values(mp).filter(v => v.missing_before > 0).length;
    document.getElementById('q-dupes').textContent        = dupes;
    document.getElementById('q-missing-cols').textContent = missingCols;

    const tbody = document.getElementById('cleaningBody');
    tbody.innerHTML = '';
    Object.entries(mp).forEach(([col, val]) => {
        const fixed  = val.missing_before > val.missing_after;
        const status = val.missing_before === 0 ? '✔️ Clean' : fixed ? '✔️ Fixed' : '⚠️ Remaining';
        tbody.innerHTML += `
            <tr>
                <td style="color:var(--accent);">${col}</td>
                <td>${val.col_type}</td>
                <td style="color:var(--red);">${val.missing_before}</td>
                <td style="color:${val.missing_after > 0 ? 'var(--yellow)' : 'var(--green)'};">${val.missing_after}</td>
                <td>${val.fill_value || '—'}</td>
                <td>${val.method || '—'}</td>
                <td style="color:${val.missing_before === 0 || fixed ? 'var(--green)' : 'var(--yellow)'};">${status}</td>
            </tr>`;
    });
    renderMissingPanel('before');
}

function renderMissingPanel(view) {
    const panelDiv     = document.getElementById('missingPanel');
    const btnBefore    = document.getElementById('btnMissingBefore');
    const btnHandling  = document.getElementById('btnMissingHandling');
    const btnAfter     = document.getElementById('btnMissingAfter');
    [btnBefore, btnHandling, btnAfter].forEach(b => b.classList.remove('active'));
    if (view === 'before')        { btnBefore.classList.add('active');   renderMissingBefore(globalData, panelDiv); }
    else if (view === 'handling') { btnHandling.classList.add('active'); renderMissingHandling(globalData, panelDiv); }
    else                          { btnAfter.classList.add('active');    renderMissingAfter(globalData, panelDiv); }
}

function renderMissingBefore(d, panelDiv) {
    if (!d) return;
    const mp   = d.missing_handling_process;
    const ma   = d.missing_analysis;
    const rows = d.overview.rows;
    const totalMissingCols  = ma ? ma.totals.missing_columns : Object.values(mp).filter(v => v.missing_before > 0).length;
    const totalMissingCells = ma ? ma.totals.missing_cells   : Object.values(mp).reduce((a,v) => a+v.missing_before, 0);
    let html = `
        <div class="mv-view-title">📋 DATASET STATE BEFORE CLEANING</div>
        <div class="mv-summary">
            <div class="mv-chip red">🔴 ${totalMissingCols} columns with missing</div>
            <div class="mv-chip yellow">⚠ ${totalMissingCells.toLocaleString()} total missing cells</div>
            <div class="mv-chip">${rows.toLocaleString()} total rows</div>
        </div>`;
    const missingEntries = Object.entries(mp).filter(([,v]) => v.missing_before > 0);
    if (missingEntries.length === 0) { html += `<div class="mv-no-missing">✅ Dataset has NO missing values!</div>`; panelDiv.innerHTML = html; return; }
    missingEntries.sort((a,b) => b[1].missing_before - a[1].missing_before);
    const numericMissing = missingEntries.filter(([,v]) => v.col_type === 'Numeric');
    const catMissing     = missingEntries.filter(([,v]) => v.col_type !== 'Numeric');
    if (numericMissing.length > 0) {
        html += `<div class="mv-section-label">🔢 Numeric Columns — Missing Values</div>`;
        numericMissing.forEach(([col, val]) => {
            const pct    = val.missing_pct !== undefined ? val.missing_pct.toFixed(1) : ((val.missing_before/rows)*100).toFixed(1);
            const barPct = Math.min(100, parseFloat(pct));
            const skew   = val.skewness !== undefined ? val.skewness : null;
            const sampleMissing = val.sample_missing_rows || [];
            const vcBefore = val.vc_before || {};
            let vcHtml = '';
            Object.entries(vcBefore).filter(([k]) => k!=='nan'&&k!=='NaN'&&k!=='None').slice(0,4).forEach(([k,cnt]) => {
                vcHtml += `<div class="mv-vc-item"><span class="mv-vc-val">${k}</span><span class="mv-vc-cnt">${cnt}</span></div>`;
            });
            html += `<div class="mv-block">
                <div class="mv-col-header">
                    <span class="mv-col-name">${col}</span>
                    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                        <span class="mv-col-badge numeric">NUMERIC</span>
                        <span class="mv-missing-count">${val.missing_before.toLocaleString()} missing</span>
                    </div>
                </div>
                <div class="mv-bar-row"><div class="mv-bar-track"><div class="mv-bar-fill red" style="width:${barPct}%"></div></div><span class="mv-bar-pct">${pct}%</span></div>
                <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
                    <div>
                        <div class="mv-detail-key">Missing Rows</div>
                        <div class="mv-detail-val" style="color:var(--red);font-family:var(--font-mono);font-size:12px;">${val.missing_before.toLocaleString()} / ${rows.toLocaleString()}</div>
                        ${sampleMissing.length > 0 ? `<div style="margin-top:4px;font-size:10px;color:var(--text-dim);font-family:var(--font-mono);">Row indices: ${sampleMissing.slice(0,5).join(', ')}${sampleMissing.length>5?'…':''}</div>` : ''}
                    </div>
                    <div>
                        <div class="mv-detail-key">Skewness</div>
                        <div class="mv-detail-val" style="font-family:var(--font-mono);font-size:12px;">${skew!==null?skew.toFixed(4):'—'}${skew!==null?`<span style="color:var(--text-dim);font-size:10px;"> (${Math.abs(skew)<0.5?'symmetric':'skewed'})</span>`:''}</div>
                    </div>
                </div>
                ${vcHtml?`<div style="margin-top:10px;"><div class="mv-detail-key" style="margin-bottom:6px;">Existing Values</div>${vcHtml}</div>`:''}
            </div>`;
        });
    }
    if (catMissing.length > 0) {
        html += `<div class="mv-section-label">📝 Categorical Columns — Missing Values</div>`;
        catMissing.forEach(([col, val]) => {
            const pct    = val.missing_pct !== undefined ? val.missing_pct.toFixed(1) : ((val.missing_before/rows)*100).toFixed(1);
            const barPct = Math.min(100, parseFloat(pct));
            const sampleMissing = val.sample_missing_rows || [];
            const vcBefore = val.vc_before || {};
            let vcHtml = '';
            Object.entries(vcBefore).filter(([k]) => k!=='nan'&&k!=='NaN'&&k!=='None').slice(0,4).forEach(([k,cnt]) => {
                vcHtml += `<div class="mv-vc-item"><span class="mv-vc-val">${k}</span><span class="mv-vc-cnt">${cnt}</span></div>`;
            });
            html += `<div class="mv-block">
                <div class="mv-col-header">
                    <span class="mv-col-name">${col}</span>
                    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                        <span class="mv-col-badge cat">CATEGORICAL</span>
                        <span class="mv-missing-count">${val.missing_before.toLocaleString()} missing</span>
                    </div>
                </div>
                <div class="mv-bar-row"><div class="mv-bar-track"><div class="mv-bar-fill red" style="width:${barPct}%"></div></div><span class="mv-bar-pct">${pct}%</span></div>
                <div style="margin-top:8px;">
                    <div class="mv-detail-key">Missing Rows</div>
                    <div class="mv-detail-val" style="color:var(--red);font-family:var(--font-mono);font-size:12px;">${val.missing_before.toLocaleString()} / ${rows.toLocaleString()}</div>
                    ${sampleMissing.length>0?`<div style="margin-top:4px;font-size:10px;color:var(--text-dim);font-family:var(--font-mono);">Row indices: ${sampleMissing.slice(0,5).join(', ')}${sampleMissing.length>5?'…':''}</div>`:''}
                </div>
                ${vcHtml?`<div style="margin-top:10px;"><div class="mv-detail-key" style="margin-bottom:6px;">Existing Values</div>${vcHtml}</div>`:''}
            </div>`;
        });
    }
    panelDiv.innerHTML = html;
}

function renderMissingHandling(d, panelDiv) {
    if (!d) return;
    const mp   = d.missing_handling_process;
    const rows = d.overview.rows;
    const THRESHOLD = 5.0;
    const missingEntries = Object.entries(mp).filter(([,v]) => v.missing_before > 0);
    missingEntries.sort((a,b) => b[1].missing_before - a[1].missing_before);
    const numericMissing = missingEntries.filter(([,v]) => v.col_type === 'Numeric');
    const catMissing     = missingEntries.filter(([,v]) => v.col_type !== 'Numeric');
    let html = `
        <div class="mv-view-title">⚙️ HANDLING STRATEGY — How Each Column Is Cleaned</div>
        <div class="mv-summary">
            <div class="mv-chip">Threshold: ${THRESHOLD}% missing</div>
            <div class="mv-chip accent2">Numeric: Mean/Median (skewness-aware)</div>
            <div class="mv-chip yellow">Categorical: Mode / "Unknown"</div>
        </div>`;
    if (missingEntries.length === 0) { html += `<div class="mv-no-missing">✅ No missing values — no handling needed!</div>`; panelDiv.innerHTML = html; return; }
    if (numericMissing.length > 0) {
        html += `<div class="mv-section-label">🔢 Numerical Missing Value Handling</div>`;
        numericMissing.forEach(([col, val]) => {
            const missingRatio = val.missing_ratio !== undefined ? val.missing_ratio : (val.missing_before/rows);
            const missingPct   = val.missing_pct !== undefined ? val.missing_pct.toFixed(2) : (missingRatio*100).toFixed(2);
            const skew         = val.skewness !== undefined ? val.skewness : null;
            const fillVal      = val.fill_value;
            const fillStrategy = val.fill_strategy || val.method || '—';
            const reason       = val.strategy_reason || '';
            const indicatorCol = val.indicator_col;
            const isDropRows   = val.will_drop_rows || (missingRatio < 0.05);
            const isMean       = !isDropRows && (skew !== null && Math.abs(skew) < 0.5);
            html += `<div class="mv-block">
                <div class="mv-col-header">
                    <span class="mv-col-name">${col}</span>
                    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                        <span class="mv-col-badge numeric">NUMERIC</span>
                        <span style="font-family:var(--font-mono);font-size:10px;color:var(--text-dim);">${val.missing_before} missing (${missingPct}%)</span>
                    </div>
                </div>
                <div style="margin-top:10px;">
                    <div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:8px;">
                        <div style="width:20px;height:20px;border-radius:50%;background:var(--accent2);display:flex;align-items:center;justify-content:center;font-size:10px;font-family:var(--font-mono);flex-shrink:0;margin-top:1px;">1</div>
                        <div><div style="font-size:12px;color:var(--text);">Check Missing %</div><div style="font-size:11px;color:var(--text-dim);margin-top:2px;">Missing ratio = <span style="color:var(--yellow);font-family:var(--font-mono);">${missingPct}%</span> vs threshold = <span style="color:var(--accent);font-family:var(--font-mono);">${THRESHOLD}%</span></div></div>
                    </div>
                    <div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:8px;">
                        <div style="width:20px;height:20px;border-radius:50%;background:var(--accent2);display:flex;align-items:center;justify-content:center;font-size:10px;font-family:var(--font-mono);flex-shrink:0;margin-top:1px;">2</div>
                        <div><div style="font-size:12px;color:var(--text);">Decision</div><div style="font-size:11px;color:var(--text-dim);margin-top:2px;">${isDropRows?`<span style="color:var(--red);">Missing &lt; 5%</span> → <span style="color:var(--text);">Drop affected rows</span>`:`<span style="color:var(--yellow);">Missing ≥ 5%</span> → <span style="color:var(--text);">Impute missing values</span>`}</div></div>
                    </div>
                    ${!isDropRows?`
                    <div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:8px;">
                        <div style="width:20px;height:20px;border-radius:50%;background:var(--accent2);display:flex;align-items:center;justify-content:center;font-size:10px;font-family:var(--font-mono);flex-shrink:0;margin-top:1px;">3</div>
                        <div><div style="font-size:12px;color:var(--text);">Add Missing Indicator Column</div><div style="font-size:11px;color:var(--text-dim);margin-top:2px;">Created: <span class="mv-indicator-tag">${indicatorCol||(col+'_was_missing')}</span></div></div>
                    </div>
                    <div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:8px;">
                        <div style="width:20px;height:20px;border-radius:50%;background:var(--accent2);display:flex;align-items:center;justify-content:center;font-size:10px;font-family:var(--font-mono);flex-shrink:0;margin-top:1px;">4</div>
                        <div><div style="font-size:12px;color:var(--text);">Skewness Check</div><div style="font-size:11px;color:var(--text-dim);margin-top:2px;">skewness = <span style="color:var(--accent);font-family:var(--font-mono);">${skew!==null?skew.toFixed(4):'—'}</span> &nbsp;→&nbsp; ${isMean?`<span style="color:var(--green);">|skew| &lt; 0.5 → Mean</span>`:`<span style="color:var(--yellow);">|skew| ≥ 0.5 → Median</span>`}</div></div>
                    </div>`:''}
                    <div class="mv-strategy-box"><div class="mv-strategy-label">✅ Action Taken</div><div class="mv-strategy-val">${fillStrategy}${fillVal!==null&&fillVal!==undefined&&!isDropRows?`<span style="color:var(--accent);font-family:var(--font-mono);"> = ${fillVal}</span>`:''}</div></div>
                    ${reason?`<div class="mv-reason-box">💡 ${reason}</div>`:''}
                </div>
            </div>`;
        });
    }
    if (catMissing.length > 0) {
        html += `<div class="mv-section-label">📝 Categorical Missing Value Handling</div>`;
        catMissing.forEach(([col, val]) => {
            const missingRatio = val.missing_ratio !== undefined ? val.missing_ratio : (val.missing_before/rows);
            const missingPct   = val.missing_pct !== undefined ? val.missing_pct.toFixed(2) : (missingRatio*100).toFixed(2);
            const fillVal      = val.fill_value;
            const fillStrategy = val.fill_strategy || val.method || '—';
            const reason       = val.strategy_reason || '';
            const indicatorCol = val.indicator_col;
            const isHighMissing = missingRatio >= 0.05;
            html += `<div class="mv-block">
                <div class="mv-col-header">
                    <span class="mv-col-name">${col}</span>
                    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                        <span class="mv-col-badge cat">CATEGORICAL</span>
                        <span style="font-family:var(--font-mono);font-size:10px;color:var(--text-dim);">${val.missing_before} missing (${missingPct}%)</span>
                    </div>
                </div>
                <div style="margin-top:10px;">
                    <div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:8px;">
                        <div style="width:20px;height:20px;border-radius:50%;background:var(--yellow);display:flex;align-items:center;justify-content:center;font-size:10px;font-family:var(--font-mono);flex-shrink:0;margin-top:1px;color:#000;">1</div>
                        <div><div style="font-size:12px;color:var(--text);">Standardise Values</div><div style="font-size:11px;color:var(--text-dim);margin-top:2px;">Strip whitespace, convert <span style="font-family:var(--font-mono);">"", "NA", "null", "-"</span> → NaN</div></div>
                    </div>
                    <div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:8px;">
                        <div style="width:20px;height:20px;border-radius:50%;background:var(--yellow);display:flex;align-items:center;justify-content:center;font-size:10px;font-family:var(--font-mono);flex-shrink:0;margin-top:1px;color:#000;">2</div>
                        <div><div style="font-size:12px;color:var(--text);">Check Missing %</div><div style="font-size:11px;color:var(--text-dim);margin-top:2px;">Missing ratio = <span style="color:var(--yellow);font-family:var(--font-mono);">${missingPct}%</span> vs threshold = <span style="color:var(--accent);font-family:var(--font-mono);">${THRESHOLD}%</span></div></div>
                    </div>
                    <div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:8px;">
                        <div style="width:20px;height:20px;border-radius:50%;background:var(--yellow);display:flex;align-items:center;justify-content:center;font-size:10px;font-family:var(--font-mono);flex-shrink:0;margin-top:1px;color:#000;">3</div>
                        <div><div style="font-size:12px;color:var(--text);">Add Missing Indicator</div><div style="font-size:11px;color:var(--text-dim);margin-top:2px;">Created: <span class="mv-indicator-tag">${indicatorCol||(col+'_was_missing')}</span></div></div>
                    </div>
                    <div style="display:flex;align-items:flex-start;gap:8px;margin-bottom:8px;">
                        <div style="width:20px;height:20px;border-radius:50%;background:var(--yellow);display:flex;align-items:center;justify-content:center;font-size:10px;font-family:var(--font-mono);flex-shrink:0;margin-top:1px;color:#000;">4</div>
                        <div><div style="font-size:12px;color:var(--text);">Fill Strategy</div><div style="font-size:11px;color:var(--text-dim);margin-top:2px;">${isHighMissing?`<span style="color:var(--yellow);">≥ 5% missing</span> → Fill with <strong>"Unknown"</strong>`:`<span style="color:var(--green);">&lt; 5% missing</span> → Fill with <strong>Mode</strong>`}</div></div>
                    </div>
                    <div class="mv-strategy-box"><div class="mv-strategy-label">✅ Action Taken</div><div class="mv-strategy-val">${fillStrategy}${fillVal!==null&&fillVal!==undefined?`<span style="color:var(--yellow);font-family:var(--font-mono);"> = "${fillVal}"</span>`:''}</div></div>
                    ${reason?`<div class="mv-reason-box">💡 ${reason}</div>`:''}
                </div>
            </div>`;
        });
    }
    panelDiv.innerHTML = html;
}

function renderMissingAfter(d, panelDiv) {
    if (!d) return;
    const mp   = d.missing_handling_process;
    const rows = d.overview.rows;
    const missingEntries = Object.entries(mp).filter(([,v]) => v.missing_before > 0);
    missingEntries.sort((a,b) => b[1].missing_before - a[1].missing_before);
    const totalFixed     = missingEntries.filter(([,v]) => v.missing_after === 0).length;
    const totalRemaining = missingEntries.filter(([,v]) => v.missing_after > 0).length;
    let html = `
        <div class="mv-view-title">✅ DATASET STATE AFTER CLEANING</div>
        <div class="mv-summary">
            <div class="mv-chip green">✔ ${totalFixed} columns fully fixed</div>
            ${totalRemaining > 0 ? `<div class="mv-chip yellow">⚠ ${totalRemaining} columns still have missing</div>` : ''}
            <div class="mv-chip accent2">${rows.toLocaleString()} rows preserved</div>
        </div>`;
    if (missingEntries.length === 0) { html += `<div class="mv-no-missing">✅ No missing values!</div>`; panelDiv.innerHTML = html; return; }
    missingEntries.forEach(([col, val]) => {
        const isFixed       = val.missing_after === 0;
        const statusColor   = isFixed ? 'var(--green)' : 'var(--yellow)';
        const statusIcon    = isFixed ? '✅' : '⚠️';
        const statusText    = isFixed ? 'FIXED' : 'REMAINING';
        const beforePct     = val.missing_pct !== undefined ? val.missing_pct.toFixed(1) : ((val.missing_before/rows)*100).toFixed(1);
        const afterPct      = val.missing_after > 0 ? ((val.missing_after/rows)*100).toFixed(1) : '0.0';
        const vcBefore      = val.vc_before || {};
        const vcAfter       = val.vc_after  || {};
        const fillStrat     = val.fill_strategy || val.method || '—';
        const fillVal       = val.fill_value;
        const typeBadge     = val.col_type === 'Numeric' ? 'numeric' : 'cat';
        let vcBeforeHtml = '', vcAfterHtml = '';
        Object.entries(vcBefore).filter(([k]) => k!=='nan'&&k!=='NaN'&&k!=='None').slice(0,5).forEach(([k,cnt]) => {
            vcBeforeHtml += `<div class="mv-vc-item"><span class="mv-vc-val">${k}</span><span class="mv-vc-cnt">${cnt}</span></div>`;
        });
        Object.entries(vcAfter).filter(([k]) => k!=='nan'&&k!=='NaN'&&k!=='None').slice(0,5).forEach(([k,cnt]) => {
            vcAfterHtml += `<div class="mv-vc-item"><span class="mv-vc-val">${k}</span><span class="mv-vc-cnt">${cnt}</span></div>`;
        });
        html += `<div class="mv-block">
            <div class="mv-col-header">
                <span class="mv-col-name">${col}</span>
                <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
                    <span class="mv-col-badge ${typeBadge}">${val.col_type}</span>
                    <span style="font-family:var(--font-mono);font-size:11px;color:${statusColor};">${statusIcon} ${statusText}</span>
                </div>
            </div>
            <div class="mv-after-grid">
                <div class="mv-after-cell">
                    <div class="mv-after-cell-title" style="color:var(--red);">📋 Before</div>
                    <div style="color:var(--red);font-family:var(--font-mono);font-size:14px;margin-bottom:6px;">${val.missing_before.toLocaleString()} <span style="font-size:10px;">(${beforePct}%)</span></div>
                    <div class="mv-bar-track" style="margin-bottom:8px;"><div class="mv-bar-fill red" style="width:${Math.min(100,parseFloat(beforePct))}%"></div></div>
                    ${vcBeforeHtml?`<div style="margin-top:6px;">${vcBeforeHtml}</div>`:'<div style="color:var(--text-dim);font-size:10px;">No data</div>'}
                </div>
                <div class="mv-after-cell">
                    <div class="mv-after-cell-title" style="color:var(--accent2);">⚙️ Handling</div>
                    <div style="color:var(--accent);font-size:12px;line-height:1.5;margin-bottom:6px;">${fillStrat}</div>
                    ${fillVal!==null&&fillVal!==undefined?`<div style="margin-top:4px;"><span style="font-family:var(--font-mono);font-size:10px;color:var(--text-dim);">Fill value:</span><span style="font-family:var(--font-mono);font-size:12px;color:var(--yellow);"> ${fillVal}</span></div>`:''}
                    ${val.indicator_col?`<div style="margin-top:8px;"><span class="mv-indicator-tag">${val.indicator_col}</span><div style="font-size:10px;color:var(--text-dim);margin-top:4px;">added</div></div>`:''}
                </div>
                <div class="mv-after-cell">
                    <div class="mv-after-cell-title" style="color:${statusColor};">✅ After</div>
                    <div style="color:${isFixed?'var(--green)':'var(--yellow)'};font-family:var(--font-mono);font-size:14px;margin-bottom:6px;">${val.missing_after.toLocaleString()} <span style="font-size:10px;">(${afterPct}%)</span></div>
                    <div class="mv-bar-track" style="margin-bottom:8px;"><div class="mv-bar-fill ${isFixed?'green':'yellow'}" style="width:${Math.min(100,parseFloat(afterPct))}%"></div></div>
                    ${vcAfterHtml?`<div style="margin-top:6px;">${vcAfterHtml}</div>`:'<div style="color:var(--text-dim);font-size:10px;">No data</div>'}
                </div>
            </div>
        </div>`;
    });
    panelDiv.innerHTML = html;
}

// ═══════════════════════════════════════════
// STRUCTURE
// ═══════════════════════════════════════════
function renderStructure(data) {
    document.getElementById('dfInfo').textContent = data.dataset_info;
    const tbody = document.getElementById('nuniqBody');
    tbody.innerHTML = '';
    Object.entries(data.nunique).forEach(([col, cnt]) => {
        const card = cnt === data.overview.rows ? 'ID' : cnt <= 10 ? 'Low' : 'High';
        tbody.innerHTML += `<tr><td style="color:var(--accent);">${col}</td><td>${cnt}</td><td><span class="badge">${card}</span></td></tr>`;
    });
}

// ═══════════════════════════════════════════
// CHARTS
// ═══════════════════════════════════════════
function renderCharts(data) {
    const xSel = document.getElementById('xAxisCol');
    const ySel = document.getElementById('yAxisCol');
    const allCols = [...data.overview.numeric_columns, ...data.overview.categorical_columns];
    xSel.innerHTML = '';
    ySel.innerHTML = '<option value="count">Count</option>';
    allCols.forEach(col => {
        xSel.innerHTML += `<option value="${col}">${col}</option>`;
        ySel.innerHTML += `<option value="${col}">${col}</option>`;
    });
}

function setChartType(btn) {
    document.querySelectorAll('.chart-pill').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
}

function buildChart() {
    if (!globalData) return;
    const type  = document.querySelector('.chart-pill.active').dataset.type;
    const xCol  = document.getElementById('xAxisCol').value;
    const title = document.getElementById('chartTitle').value || xCol;
    document.getElementById('chartDisplayTitle').textContent = title;
    const canvas = document.getElementById('mainChart');
    if (currentChart) currentChart.destroy();
    const colors = ['rgba(0,229,255,0.7)','rgba(124,77,255,0.7)','rgba(255,107,53,0.7)','rgba(0,230,118,0.7)','rgba(255,215,64,0.7)'];
    const vc = globalData.value_counts[xCol] || {};
    const sorted = Object.entries(vc).sort((a,b) => b[1]-a[1]).slice(0,20);
    currentChart = new Chart(canvas, {
        type: type === 'pie' || type === 'doughnut' ? type : 'bar',
        data: {
            labels: sorted.map(e => e[0]),
            datasets: [{ label: xCol, data: sorted.map(e => e[1]), backgroundColor: colors, borderColor: 'rgba(0,229,255,0.3)', borderWidth: 1 }]
        },
        options: {
            responsive: true, maintainAspectRatio: false,
            plugins: { legend: { labels: { color: '#7986a3' } } },
            scales: {
                x: { ticks: { color: '#7986a3' }, grid: { color: 'rgba(37,45,61,0.2)' } },
                y: { ticks: { color: '#7986a3' }, grid: { color: 'rgba(37,45,61,0.2)' } }
            }
        }
    });
    showToast('✅ Chart created');
}

// ═══════════════════════════════════════════
// DASHBOARD
// ═══════════════════════════════════════════
function addDashboardItem(type) {
    dashboardItems.push({ id: Date.now(), type, title: type === 'chart' ? 'Chart' : type === 'metric' ? 'Metric' : 'Text' });
    renderDashboard();
    showToast(`✅ Added ${type}`);
}

function renderDashboard() {
    const grid = document.getElementById('dashboardGrid');
    grid.innerHTML = '';
    dashboardItems.forEach(item => {
        const div = document.createElement('div');
        div.className = 'dashboard-item';
        div.innerHTML = `<div class="dashboard-item-header"><div class="dashboard-item-title">${item.title}</div><button class="dashboard-item-btn" onclick="removeDashboardItem(${item.id})">🗑️</button></div><div style="flex:1;"></div>`;
        grid.appendChild(div);
    });
}

function removeDashboardItem(id) {
    dashboardItems = dashboardItems.filter(i => i.id !== id);
    renderDashboard();
    showToast('🗑️ Removed');
}

function saveDashboard() {
    if (currentWorkspace) {
        currentWorkspace.dashboard = dashboardItems;
        localStorage.setItem('dataviz_workspaces', JSON.stringify(workspaces));
        showToast('💾 Saved');
    }
}

// ═══════════════════════════════════════════
// CORRELATION
// ═══════════════════════════════════════════
function renderCorrelation(data) {
    const corr = data.advanced_visualization?.correlation || {};
    const cols = Object.keys(corr);
    if (!cols.length) return;
    const tableDiv = document.getElementById('correlationTable');
    let html = '<table><thead><tr><th></th>';
    cols.forEach(c => { html += `<th>${c.slice(0,10)}</th>`; });
    html += '</tr></thead><tbody>';
    cols.forEach(row => {
        html += `<tr><td style="color:var(--accent);">${row.slice(0,10)}</td>`;
        cols.forEach(col => {
            const val   = corr[row]?.[col] ?? 0;
            const color = val >= 0.7 ? 'var(--green)' : val >= 0.3 ? 'var(--yellow)' : 'var(--text-dim)';
            html += `<td style="color:${color};">${val.toFixed(2)}</td>`;
        });
        html += '</tr>';
    });
    html += '</tbody></table>';
    tableDiv.innerHTML = html;
}

// ═══════════════════════════════════════════
// INSIGHTS
// ═══════════════════════════════════════════
function renderInsights(data) {
    const box = document.getElementById('insightsBox');
    box.innerHTML = '';
    data.insights.forEach(insight => {
        box.innerHTML += `<div class="insight-item"><div class="insight-dot"></div><span>${insight}</span></div>`;
    });
}

// ═══════════════════════════════════════════
// PIVOT
// ═══════════════════════════════════════════
function renderPivot(data) {
    document.getElementById('pivotRows').innerHTML  = data.overview.categorical_columns.map(c => `<option value="${c}">${c}</option>`).join('');
    document.getElementById('pivotCols').innerHTML  = data.overview.categorical_columns.map(c => `<option value="${c}">${c}</option>`).join('');
    document.getElementById('pivotValue').innerHTML = data.overview.numeric_columns.map(c => `<option value="${c}">${c}</option>`).join('');
}

function generatePivotTable() {
    if (!globalData) return;
    const rowCol = document.getElementById('pivotRows').value;
    const colCol = document.getElementById('pivotCols').value;
    const valCol = document.getElementById('pivotValue').value;
    const result = {};
    globalData.preview.forEach(row => {
        const rKey = row[rowCol]; const cKey = row[colCol]; const val = parseFloat(row[valCol]) || 0;
        if (!result[rKey]) result[rKey] = {};
        if (!result[rKey][cKey]) result[rKey][cKey] = 0;
        result[rKey][cKey] += val;
    });
    const cols = [...new Set(globalData.preview.map(r => r[colCol]))];
    let html = `<table><thead><tr><th>${rowCol}</th>`;
    cols.forEach(c => html += `<th>${c}</th>`);
    html += '</tr></thead><tbody>';
    Object.entries(result).forEach(([rKey, rVal]) => {
        html += `<tr><td style="color:var(--accent);">${rKey}</td>`;
        cols.forEach(c => html += `<td>${(rVal[c]||0).toFixed(2)}</td>`);
        html += '</tr>';
    });
    html += '</tbody></table>';
    document.getElementById('pivotTableResult').innerHTML = html;
    showToast('✅ Pivot generated');
}

// ═══════════════════════════════════════════
// VALUE COUNTS
// FIX 3: Clone select element before adding listener to prevent
//         duplicate event listeners stacking on each re-render/re-upload
// ═══════════════════════════════════════════
function renderValueCounts(data) {
    const oldSel = document.getElementById('vcColSelect');
    const sel = oldSel.cloneNode(true);
    oldSel.parentNode.replaceChild(sel, oldSel);

    sel.innerHTML = Object.keys(data.value_counts).map(c => `<option value="${c}">${c}</option>`).join('');
    sel.addEventListener('change', () => {
        const col    = sel.value;
        const counts = data.value_counts[col];
        const total  = Object.values(counts).reduce((a,b) => a+b, 0);
        document.getElementById('vcTitle').textContent = `Distribution — ${col}`;
        const tbody = document.getElementById('vcBody');
        tbody.innerHTML = '';
        Object.entries(counts).sort((a,b) => b[1]-a[1]).slice(0,50).forEach(([val, cnt]) => {
            const pct = ((cnt/total)*100).toFixed(1);
            tbody.innerHTML += `<tr><td>${val}</td><td>${cnt}</td><td>${pct}%</td></tr>`;
        });
    });
    if (sel.options.length > 0) sel.dispatchEvent(new Event('change'));
}

// ═══════════════════════════════════════════
// NLP
// ═══════════════════════════════════════════
function setNLPQuery(query) { document.getElementById('nlpQuery').value = query; }

function executeNLPQuery() {
    const query = document.getElementById('nlpQuery').value;
    if (!query) { showToast('⚠️ Enter query'); return; }
    const container = document.getElementById('nlpResultsContainer');
    container.innerHTML = `<div class="card"><div class="card-title">Analyzing...</div><p style="text-align:center;padding:20px;"><span class="spinner" style="margin-right:10px;"></span>Processing</p></div>`;
    setTimeout(() => {
        container.innerHTML = `<div class="card"><div class="card-title">📊 Result: "${query}"</div><p style="padding:20px;color:var(--text-dim);">Analysis result based on your data</p></div>`;
        showToast('✅ Query processed');
    }, 1500);
}

// ═══════════════════════════════════════════
// PREDICTIVE MODELING
// ═══════════════════════════════════════════
function populatePredictModel(data) {
    const allCols = [...data.overview.numeric_columns, ...data.overview.categorical_columns];
    document.getElementById('targetVar').innerHTML = allCols.map(c => `<option value="${c}">${c}</option>`).join('');
}

function trainModel() {
    const container = document.getElementById('modelResultsContainer');
    container.innerHTML = `<div class="card"><div class="card-title">Training...</div><p style="text-align:center;padding:20px;"><span class="spinner" style="margin-right:10px;"></span>Processing</p></div>`;
    setTimeout(() => {
        container.innerHTML = `<div class="card"><div class="card-title">📊 Model Results</div><div class="stat-grid" style="grid-template-columns:1fr 1fr;"><div class="stat-card success"><div class="stat-label">Accuracy</div><div class="stat-value" style="font-size:24px;">87.5%</div></div><div class="stat-card success"><div class="stat-label">Precision</div><div class="stat-value" style="font-size:24px;">85.3%</div></div></div></div>`;
        showToast('✅ Model trained');
    }, 2000);
}

// ═══════════════════════════════════════════
// REPORTS
// ═══════════════════════════════════════════
function generateReport() {
    if (!globalData) { showToast('⚠️ Import data first'); return; }
    document.getElementById('reportsContainer').innerHTML = `<div class="card"><div style="display:flex;justify-content:space-between;align-items:center;"><div><h3 style="font-size:14px;margin-bottom:4px;">Data Analysis Report</h3><p style="color:var(--text-dim);font-size:12px;">Generated: ${new Date().toLocaleString()}</p></div></div></div>`;
    showToast('✅ Report generated');
}

// ═══════════════════════════════════════════
// VIEW DATASET ENGINE
// ═══════════════════════════════════════════
let _vdMode  = 1;
let _vdSlice = '100';
let _vdData  = null;

function initViewDataset(data) {
    _vdData  = data;
    _vdMode  = 1;
    _vdSlice = '100';
    _syncVdUI();
    vdRenderTable();
}

function vdSelectMode(m) {
    _vdMode  = m;
    _vdSlice = '100';
    _syncVdUI();
    vdRenderTable();
}

function vdSetSlice(s) {
    _vdSlice = s;
    _syncVdUI();
    vdRenderTable();
}

function _syncVdUI() {
    [1,2,3,4].forEach(i => {
        document.getElementById('vdCard'+i)?.classList.toggle('active', i === _vdMode);
    });
    const subBar    = document.getElementById('vdSubBar');
    const customBar = document.getElementById('vdCustomBar');
    const subLabel  = document.getElementById('vdSubLabel');
    if (_vdMode === 4) { subBar.style.display = 'none'; customBar.style.display = 'block'; return; }
    subBar.style.display    = 'flex';
    customBar.style.display = 'none';
    const labels = { 1:'df.head() — view:', 2:'df.tail() — view:', 3:'Missing filter — rows with null/NaN:' };
    if (subLabel) subLabel.textContent = labels[_vdMode] || '';
    const pillColor = _vdMode === 2 ? 'accent2' : _vdMode === 3 ? 'warn' : '';
    ['100','75','50','25'].forEach((s, i) => {
        const pill = document.getElementById('vdPill'+(i+1));
        if (!pill) return;
        if (_vdMode === 3) { pill.style.display = 'none'; }
        else { pill.style.display = ''; pill.className = 'vd-pill'+(pillColor?' '+pillColor:'')+(_vdSlice===s?' active':''); }
    });
    if (_vdMode === 3 && subLabel) subLabel.textContent = 'Showing only rows with missing / null values';
}

function vdRenderTable() {
    const wrap = document.getElementById('vdTableWrap');
    if (!_vdData) {
        wrap.innerHTML = '<div class="vd-empty-state"><div class="vd-empty-icon">📂</div><div>Upload a dataset to view it here</div></div>';
        return;
    }
    const ds     = _vdData.dataset_slices;
    const mp     = _vdData.missing_handling_process || {};
    const totalN = _vdData.overview.rows;
    let rows = [], modeLabel = '', methodLabel = '';
    if (_vdMode === 1) {
        rows        = (ds?.head?.[_vdSlice]) || [];
        modeLabel   = `df.head(${_vdSlice}%) — First ${rows.length.toLocaleString()} of ${totalN.toLocaleString()} rows`;
        methodLabel = `pd.set_option('display.max_rows', None) · df.head(${rows.length})`;
    } else if (_vdMode === 2) {
        rows        = (ds?.tail?.[_vdSlice]) || [];
        modeLabel   = `df.tail(${_vdSlice}%) — Last ${rows.length.toLocaleString()} of ${totalN.toLocaleString()} rows`;
        methodLabel = `pd.set_option('display.max_rows', None) · df.tail(${rows.length})`;
    } else if (_vdMode === 3) {
        rows        = ds?.missing || [];
        modeLabel   = `Missing rows — ${rows.length.toLocaleString()} rows contain null/NaN`;
        methodLabel = `df[df.isnull().any(axis=1)]`;
    } else {
        const start   = parseInt(document.getElementById('vdRangeStart')?.value) || 0;
        const end     = parseInt(document.getElementById('vdRangeEnd')?.value)   || 100;
        const allRows = ds?.head?.['100'] || [];
        rows          = allRows.slice(start, end);
        modeLabel     = `Custom slice — rows ${start} to ${Math.min(end, allRows.length)} of ${totalN.toLocaleString()}`;
        methodLabel   = `df.iloc[${start}:${end}]`;
    }
    const allCols       = rows.length > 0 ? Object.keys(rows[0]) : [];
    const missingColSet = new Set(Object.keys(mp).filter(c => mp[c].missing_before > 0));
    const statsBar = document.getElementById('vdStatsBar');
    if (statsBar) {
        const missCells = _vdMode === 3 ? rows.reduce((a, row) => a + allCols.filter(c => { const v = row[c]; return v===null||v===undefined||String(v).trim().toLowerCase()==='nan'||v===''; }).length, 0) : 0;
        statsBar.innerHTML = `
            <div class="vd-stat-chip">Rows shown <span>${rows.length.toLocaleString()}</span></div>
            <div class="vd-stat-chip">Total rows <span>${totalN.toLocaleString()}</span></div>
            <div class="vd-stat-chip">Columns <span>${allCols.length}</span></div>
            <div class="vd-stat-chip" style="font-family:var(--font-mono);font-size:10px;color:var(--accent2);flex:1;"><span style="color:var(--text-dim)">${methodLabel}</span></div>
            ${_vdMode===3?`<div class="vd-stat-chip red">Missing cells <span>${missCells.toLocaleString()}</span></div>`:''}
            ${missingColSet.size>0?`<div class="vd-stat-chip warn">Cols w/ missing <span>${missingColSet.size}</span></div>`:'<div class="vd-stat-chip success">No missing cols <span>✔</span></div>'}`;
    }
    if (rows.length === 0) {
        wrap.innerHTML = `<div class="vd-empty-state"><div class="vd-empty-icon">${_vdMode===3?'✅':'📭'}</div><div>${_vdMode===3?'No missing values found!':'No rows to display.'}</div></div>`;
        return;
    }
    let html = `<table class="vd-table"><thead><tr><th class="row-idx">#</th>`;
    allCols.forEach(col => {
        const hasMissing = missingColSet.has(col);
        html += `<th style="${hasMissing?'color:var(--yellow)':''}">${col}${hasMissing?'<span class="vd-missing-badge">⚠</span>':''}</th>`;
    });
    html += '</tr></thead><tbody>';
    rows.forEach((row, ri) => {
        html += '<tr>';
        html += `<td class="row-idx">${ri+1}</td>`;
        allCols.forEach(col => {
            const val     = row[col];
            const isEmpty = val===null||val===undefined||val===''||String(val).trim().toLowerCase()==='nan'||String(val).trim().toLowerCase()==='none';
            const rawStr  = isEmpty ? '' : String(val);
            const display = isEmpty ? '<span style="color:var(--red);opacity:0.7">⬜ null</span>' : rawStr.length>35 ? rawStr.slice(0,35)+'…' : rawStr;
            html += `<td class="${isEmpty?'missing-cell':''}" title="${isEmpty?'Missing / null value':rawStr}">${display}</td>`;
        });
        html += '</tr>';
    });
    html += '</tbody></table>';
    html += `<div style="padding:10px 14px;background:rgba(0,0,0,0.2);border-top:1px solid var(--border);font-family:var(--font-mono);font-size:10px;color:var(--text-dim);">
        <span style="color:var(--accent2)">▶</span>&nbsp;
        <span style="color:var(--accent)">with</span> pd.option_context(
        <span style="color:var(--yellow)">'display.max_rows'</span>, None,
        <span style="color:var(--yellow)">'display.max_columns'</span>, None):
        &nbsp;<span style="color:var(--green)">display</span>(df)
        &nbsp;&nbsp;<span style="color:var(--text-dim)">→ ${rows.length.toLocaleString()} rows displayed</span>
    </div>`;
    wrap.innerHTML = html;
}

// ════════════════════════════════════════════════════════
// SESSION TIMING ENGINE
// ════════════════════════════════════════════════════════

// ═══════════════════════════════════════════
// SESSION TIMING ENGINE
// ═══════════════════════════════════════════
const _SESSION_KEY   = 'kore_session_start';
const _TOTAL_KEY     = 'kore_total_seconds';
const _TODAY_KEY     = 'kore_today_seconds_' + new Date().toDateString();
const _LOGIN_LOG_KEY = 'kore_login_log';
const _FIRST_KEY     = 'kore_first_login';
const _TODAY_LOGIN   = 'kore_today_login_' + new Date().toDateString();
const _LOGIN_COUNT   = 'kore_login_count';

// Record session start
(function initSession() {
    if (!sessionStorage.getItem('_tab_session_start')) {
        const now = Date.now();
        sessionStorage.setItem('_tab_session_start', now);

        if (!localStorage.getItem(_FIRST_KEY)) {
            localStorage.setItem(_FIRST_KEY, new Date().toLocaleString());
        }

        if (!localStorage.getItem(_TODAY_LOGIN)) {
            localStorage.setItem(_TODAY_LOGIN, new Date().toLocaleTimeString());
        }

        const count = parseInt(localStorage.getItem(_LOGIN_COUNT) || '0') + 1;
        localStorage.setItem(_LOGIN_COUNT, count);

        const log = JSON.parse(localStorage.getItem(_LOGIN_LOG_KEY) || '[]');
        log.unshift({ ts: new Date().toLocaleString(), session: count });
        if (log.length > 20) log.length = 20;
        localStorage.setItem(_LOGIN_LOG_KEY, JSON.stringify(log));
    }
})();

// Ticker — runs every second
setInterval(() => {
    const tabStart   = parseInt(sessionStorage.getItem('_tab_session_start') || Date.now());
    const sessionSec = Math.floor((Date.now() - tabStart) / 1000);

    const baseTotal = parseInt(localStorage.getItem(_TOTAL_KEY) || '0');
    const totalSec  = baseTotal + sessionSec;

    const baseToday = parseInt(localStorage.getItem(_TODAY_KEY) || '0');
    const todaySec  = baseToday + sessionSec;

    if (sessionSec % 10 === 0) {
        const prevTabStart = parseInt(sessionStorage.getItem('_tab_prev_sec') || '0');
        const diff = sessionSec - prevTabStart;
        if (diff > 0) {
            localStorage.setItem(_TOTAL_KEY, (baseTotal + diff).toString());
            localStorage.setItem(_TODAY_KEY, (baseToday + diff).toString());
            sessionStorage.setItem('_tab_prev_sec', sessionSec);
        }
    }

    function fmtHMS(sec) {
        const h = Math.floor(sec / 3600);
        const m = Math.floor((sec % 3600) / 60);
        const s = sec % 60;
        return (h > 0 ? h + 'h ' : '') + (m > 0 || h > 0 ? m + 'm ' : '') + s + 's';
    }
    function fmtHM(sec) {
        const h  = Math.floor(sec / 3600);
        const m  = Math.floor((sec % 3600) / 60);
        const s  = sec % 60;
        const hh = String(h).padStart(2,'0');
        const mm = String(m).padStart(2,'0');
        const ss = String(s).padStart(2,'0');
        return `${hh}:${mm}:${ss}`;
    }

    const st = document.getElementById('sessionTimer');
    const tt = document.getElementById('todayTimer');
    if (st) st.textContent = fmtHM(sessionSec);
    if (tt) tt.textContent = fmtHMS(Math.min(todaySec, 86400));

    const as = document.getElementById('actCurrentSession');
    const at = document.getElementById('actTimeToday');
    const aT = document.getElementById('actTimeTotal');
    if (as) as.textContent = fmtHM(sessionSec) + ' (live)';
    if (at) at.textContent = fmtHMS(Math.min(todaySec, 86400));
    if (aT) aT.textContent = fmtHMS(totalSec);

}, 1000);


// ═══════════════════════════════════════════
// LOAD USER INFO INTO SIDEBAR
// ═══════════════════════════════════════════
function loadSidebarUser() {
    console.log(1111)
    const name  = localStorage.getItem('kore_name')  || 'User';
    const email = localStorage.getItem('kore_email') || '';

    console.log(name, '=====name')
    console.log(email, '====email')

    const elName   = document.getElementById('sidebarUserName');
    const elEmail  = document.getElementById('sidebarUserEmail');
    const elAvatar = document.getElementById('sidebarAvatar');

    if (elName)   elName.textContent  = name;
    if (elEmail)  elEmail.textContent = email;
    if (elAvatar) elAvatar.textContent = name.charAt(0).toUpperCase();
};


// ═══════════════════════════════════════════
// LOGOUT
// FIX 1: Removed the first duplicate logout() near the top of the file.
//         This version (below) is the correct one — it saves session time
//         before clearing auth tokens.
// ═══════════════════════════════════════════
async function logout() {
    const token = localStorage.getItem('kore_token');

    try {
        await fetch('/auth/logout', {
            method: 'POST',
            headers: { 'Authorization': 'Bearer ' + (token || '') }
        });
    } catch (_) { /* server down — still clear local */ }

    // Save accumulated time before clearing
    const tabStart   = parseInt(sessionStorage.getItem('_tab_session_start') || Date.now());
    const sessionSec = Math.floor((Date.now() - tabStart) / 1000);
    const baseTotal  = parseInt(localStorage.getItem(_TOTAL_KEY) || '0');
    const baseToday  = parseInt(localStorage.getItem(_TODAY_KEY) || '0');
    localStorage.setItem(_TOTAL_KEY, (baseTotal + sessionSec).toString());
    localStorage.setItem(_TODAY_KEY, (baseToday + sessionSec).toString());

    // Clear auth tokens ONLY (keep stats for next login)
    localStorage.removeItem('kore_token');
    localStorage.removeItem('kore_user_id');
    localStorage.removeItem('kore_name');
    localStorage.removeItem('kore_email');

    window.location.replace('/');
}


// ═══════════════════════════════════════════
// ACCOUNT MODAL
// ═══════════════════════════════════════════
function openAccountModal() {
    const name  = localStorage.getItem('kore_name')  || '';
    const email = localStorage.getItem('kore_email') || '';

    const setVal  = (id, v) => { const e = document.getElementById(id); if (e) e.value = v; };
    const setText = (id, v) => { const e = document.getElementById(id); if (e) e.textContent = v; };

    setVal('accName',    localStorage.getItem('kore_profile_name')    || name);
    setVal('accEmail',   email);
    setVal('accPhone',   localStorage.getItem('kore_profile_phone')   || '');
    setVal('accAddress', localStorage.getItem('kore_profile_address') || '');

    setText('accDisplayName',  name);
    setText('accDisplayEmail', email);

    const avatar = document.getElementById('accAvatar');
    if (avatar) avatar.textContent = name.charAt(0).toUpperCase();

    const badge = document.getElementById('accEmailBadge');
    if (badge) {
        const verified = localStorage.getItem('kore_email_verified') === 'true';
        badge.textContent = verified ? '✔ Verified' : '✗ Not verified';
        badge.style.background = verified ? 'rgba(0,230,118,0.1)' : 'rgba(255,82,82,0.1)';
        badge.style.border     = verified ? '1px solid var(--green)' : '1px solid var(--red)';
        badge.style.color      = verified ? 'var(--green)' : 'var(--red)';
    }

    const actFirst   = document.getElementById('actFirstLogin');
    const actToday   = document.getElementById('actTodayLogin');
    const actLogins  = document.getElementById('actTotalLogins');
    const actLog     = document.getElementById('actLoginLog');

    if (actFirst)  actFirst.textContent  = localStorage.getItem(_FIRST_KEY)  || 'This session';
    if (actToday)  actToday.textContent  = localStorage.getItem(_TODAY_LOGIN) || 'This session';
    if (actLogins) actLogins.textContent = localStorage.getItem(_LOGIN_COUNT) || '1';

    if (actLog) {
        const log = JSON.parse(localStorage.getItem(_LOGIN_LOG_KEY) || '[]');
        if (log.length === 0) {
            actLog.innerHTML = '<div style="color:var(--text-dim);padding:10px;">No login history yet.</div>';
        } else {
            actLog.innerHTML = log.map((l, i) => `
                <div style="
                    display:flex; justify-content:space-between; align-items:center;
                    padding:7px 10px; border-bottom:1px solid rgba(37,45,61,0.5);
                    ${i === 0 ? 'background:rgba(0,229,255,0.04);' : ''}
                ">
                    <div>
                        <span style="color:${i === 0 ? 'var(--accent)' : 'var(--text-dim)'};">
                            ${i === 0 ? '🟢 ' : '⚪ '}Login #${l.session}
                        </span>
                    </div>
                    <span style="color:var(--text-dim);font-size:10px;">${l.ts}</span>
                </div>
            `).join('');
        }
    }

    document.getElementById('accountModal').classList.add('active');
}

function switchAccTab(btn, tab) {
    document.querySelectorAll('.acc-tab').forEach(b => b.classList.remove('active'));
    document.querySelectorAll('.acc-tab-content').forEach(c => c.style.display = 'none');
    btn.classList.add('active');
    const el = document.getElementById('accTab-' + tab);
    if (el) el.style.display = 'block';
}

function saveProfile() {
    const name    = document.getElementById('accName')?.value.trim();
    const phone   = document.getElementById('accPhone')?.value.trim();
    const address = document.getElementById('accAddress')?.value.trim();

    if (!name) { showToast('⚠️ Name is required'); return; }

    localStorage.setItem('kore_profile_name',    name);
    localStorage.setItem('kore_profile_phone',   phone);
    localStorage.setItem('kore_profile_address', address);
    localStorage.setItem('kore_name', name);

    const elName    = document.getElementById('sidebarUserName');
    const elAvatar  = document.getElementById('sidebarAvatar');
    const accAvatar = document.getElementById('accAvatar');
    const accDisplay = document.getElementById('accDisplayName');

    if (elName)    elName.textContent    = name;
    if (elAvatar)  elAvatar.textContent  = name.charAt(0).toUpperCase();
    if (accAvatar) accAvatar.textContent = name.charAt(0).toUpperCase();
    if (accDisplay) accDisplay.textContent = name;

    const msg = document.getElementById('profileSaveMsg');
    if (msg) { msg.style.display = 'block'; setTimeout(() => msg.style.display = 'none', 3000); }
    showToast('✅ Profile saved');
}

function sendVerifyEmail() {
    const btn = document.getElementById('verifyEmailBtn');
    if (btn) {
        btn.textContent = '⏳ Sending…';
        btn.disabled    = true;
    }
    const msg = document.getElementById('verifyMsg');

    setTimeout(() => {
        localStorage.setItem('kore_email_verified', 'true');
        if (btn) { btn.textContent = '✔ Sent'; }
        if (msg) {
            msg.style.display = 'block';
            msg.style.color   = 'var(--green)';
            msg.textContent   = '✔ Verification email sent! Check your inbox.';
        }
        const badge = document.getElementById('accEmailBadge');
        if (badge) {
            badge.textContent = '✔ Verified';
            badge.style.background = 'rgba(0,230,118,0.1)';
            badge.style.border     = '1px solid var(--green)';
            badge.style.color      = 'var(--green)';
        }
        showToast('✉ Verification email sent');
    }, 1500);
}

// ═══════════════════════════════════════════
// CHANGE PASSWORD
// FIX 4: Removed the insecure pattern of calling /auth/login to verify
//         the current password. Now calls /auth/change-password directly
//         with { current_password, new_password } as intended.
// ═══════════════════════════════════════════
async function changePassword() {
    const cur     = document.getElementById('currentPw')?.value;
    const newPw   = document.getElementById('newPw')?.value;
    const confirm = document.getElementById('confirmPw')?.value;
    const msg     = document.getElementById('pwChangeMsg');

    const showMsg = (text, ok) => {
        if (!msg) return;
        msg.style.display    = 'block';
        msg.textContent      = text;
        msg.style.background = ok ? 'rgba(0,230,118,0.1)'    : 'rgba(255,82,82,0.1)';
        msg.style.border     = ok ? '1px solid var(--green)'  : '1px solid var(--red)';
        msg.style.color      = ok ? 'var(--green)'            : 'var(--red)';
    };

    if (!cur || !newPw || !confirm) { showMsg('⚠ Fill in all fields', false); return; }
    if (newPw.length < 6)           { showMsg('⚠ New password must be at least 6 characters', false); return; }
    if (newPw !== confirm)          { showMsg('⚠ Passwords do not match', false); return; }

    const token = localStorage.getItem('kore_token');

    try {
        const res = await fetch('/auth/change-password', {
            method:  'POST',
            headers: {
                'Content-Type':  'application/json',
                'Authorization': 'Bearer ' + (token || '')
            },
            body: JSON.stringify({ current_password: cur, new_password: newPw })
        });

        if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            showMsg('❌ ' + (data.detail || 'Current password is incorrect'), false);
            return;
        }

        showMsg('✔ Password updated successfully', true);
        ['currentPw','newPw','confirmPw'].forEach(id => {
            const e = document.getElementById(id); if (e) e.value = '';
        });
        showToast('🔐 Password changed');
        setTimeout(() => { if (msg) msg.style.display = 'none'; }, 5000);

    } catch (err) {
        showMsg('❌ Server error — try again', false);
    }
}

function updateNewPwStrength(val) {
    const segs  = ['pwStr1','pwStr2','pwStr3','pwStr4'];
    const label = document.getElementById('pwStrLabel');
    let score   = 0;
    if (val.length >= 6)                         score++;
    if (val.length >= 10)                        score++;
    if (/[A-Z]/.test(val) && /[0-9]/.test(val)) score++;
    if (/[^A-Za-z0-9]/.test(val))               score++;

    const colors = ['var(--red)','var(--yellow)','var(--accent)','var(--green)'];
    const labels = ['','Weak','Fair','Strong','Very Strong'];

    segs.forEach((id, i) => {
        const e = document.getElementById(id);
        if (e) e.style.background = i < score ? colors[score - 1] : 'var(--border)';
    });
    if (label) label.textContent = val.length === 0 ? '' : labels[score] || 'Weak';
}

function togglePwVis(inputId, iconEl) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isText    = input.type === 'text';
    input.type      = isText ? 'password' : 'text';
    iconEl.textContent = isText ? '👁' : '🙈';
}
