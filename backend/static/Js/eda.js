/**
 * eda.js — Kore_data-ex EDA Module  v6.0
 *
 * CHANGES vs v5.1
 * ─────────────────────────────────────────────────────────────
 * NEW 1  Unified Overview + Dataset Dashboard
 *         renderOverview() now renders a full merged dashboard:
 *         - Clickable metric cards (rows, cols, missing, numeric,
 *           categorical, quality) each drill down inline
 *         - Tabbed dataset preview below the cards
 *         - Edit Dataset side navigation panel (right drawer)
 *
 * NEW 2  Advanced dataset view controls
 *         HEAD / TAIL / CUSTOM modes with 25/50/75/100% slices
 *         Custom mode: user types head N + tail M rows
 *
 * NEW 3  Column Insights drill-down
 *         Clicking Numeric Columns → distribution table per col
 *         Clicking Categorical Columns → unique values per col
 *
 * NEW 4  Edit Dataset side panel
 *         Slide-in right panel with quick links to:
 *         Overview Dataset, Edit Dataset (placeholder), Data
 *         Quality, Structure, Missing Values, Value Count,
 *         EDA Accuracy
 *
 * ALL v5.1 fixes kept intact, existing render functions unchanged.
 */

// ─── State ────────────────────────────────────────────────────────────────────

let globalData = null;

// ─── Upload ───────────────────────────────────────────────────────────────────

async function uploadFile(file) {
  if (!file) return;

  const formData  = new FormData();
  formData.append('file', file);

  const progressEl = document.getElementById('upload-progress');
  const statusEl   = document.getElementById('upload-status');
  const spinnerEl  = document.getElementById('upload-spinner');

  if (spinnerEl)  spinnerEl.style.display = 'block';
  if (progressEl) { progressEl.style.display = 'block'; progressEl.value = 0; }
  if (statusEl)   statusEl.textContent = 'Uploading…';

  try {
    const res = await fetch('/upload', {
      method:  'POST',
      headers: { 'Authorization': 'Bearer ' + localStorage.getItem('kore_token') },
      body:    formData
    });

    if (!res.ok) throw new Error('Upload failed: ' + res.statusText);
    if (progressEl) progressEl.value = 70;

    const data = await res.json();
    globalData = data;
    window._globalDataForCode = data;

    if (progressEl) progressEl.value = 100;
    if (statusEl)   statusEl.textContent = '✓ File processed successfully';
    if (spinnerEl)  spinnerEl.style.display = 'none';

    NotificationManager.add(`"${file.name}" uploaded and analysed`, 'success');
    showSection('overview');
    renderOverview(data);
    renderEDAAccuracy(data);

  } catch (err) {
    console.error('Upload error:', err);
    if (statusEl)  statusEl.textContent = '✗ ' + err.message;
    if (spinnerEl) spinnerEl.style.display = 'none';
    NotificationManager.add('Upload failed: ' + err.message, 'error');
  }
}

// ─── Section Navigation ───────────────────────────────────────────────────────

function showSection(name) {
  document.querySelectorAll('.content-section').forEach(s => s.classList.remove('active'));
  const target = document.getElementById('section-' + name);
  if (target) target.classList.add('active');
  document.querySelectorAll('.nav-item').forEach(i => {
    i.classList.toggle('active', i.dataset.section === name);
  });
}

// ─── Skeleton / Empty helpers ─────────────────────────────────────────────────

function skeletonHtml(rows = 3) {
  return Array(rows).fill(0).map(() =>
    '<div class="skeleton-row"><div class="skeleton-bar"></div></div>'
  ).join('');
}

function requireData(sectionName) {
  if (!globalData) {
    return `<div class="empty-state">
      <div class="empty-icon">📊</div>
      <p>No dataset loaded. Please <button class="btn-link" onclick="showSection('upload')">upload a file</button> first.</p>
    </div>`;
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════════════════
//  UNIFIED OVERVIEW + DATASET DASHBOARD  (v6.0 — NEW)
// ═══════════════════════════════════════════════════════════════════════════════

// ── Active drill-down state ───────────────────────────────────────────────────
let _ovDrillActive   = null;   // which card is expanded
let _ovViewMode      = 'head'; // head | tail | custom
let _ovViewPct       = 100;    // 25 | 50 | 75 | 100
let _ovCustomHead    = 20;
let _ovCustomTail    = 10;
let _ovColFilter     = '';
let _ovSort          = { col: null, dir: 'asc' };
let _ovEditPanelOpen = false;

// ── Colour helper for quality score ──────────────────────────────────────────
function _qColor(score) {
  if (score == null) return 'var(--text-muted)';
  if (score >= 90) return '#10b981';
  if (score >= 75) return '#3b82f6';
  if (score >= 60) return '#f59e0b';
  return '#ef4444';
}

// ── Main render entry ─────────────────────────────────────────────────────────
function renderOverview(data) {
  const container = document.getElementById('overview-content');
  if (!container) return;
  const noData = requireData('overview');
  if (noData) { container.innerHTML = noData; return; }

  const d      = data || globalData;
  const ov     = d.overview             || {};
  const ma     = d.missing_analysis     || {};
  const totals = ma.totals              || {};
  const dq     = d.data_quality         || {};
  const perf   = d._performance_metrics || {};
  const acc    = d.eda_accuracy          || {};

  const rows         = ov.rows       ?? '—';
  const cols         = ov.columns    ?? '—';
  const numCols      = (ov.numeric_columns     || []);
  const catCols      = (ov.categorical_columns || []);
  const missingCells = totals.missing_cells   ?? 0;
  const qualScore    = dq.quality_score       ?? null;
  const grade        = acc.grade              || '—';
  const accColor     = _qColor(qualScore);

  container.innerHTML = `
    <!-- ── Edit Panel Overlay ── -->
    <div id="ov-edit-overlay" style="display:none; position:fixed; inset:0; background:rgba(0,0,0,0.45);
         z-index:800; backdrop-filter:blur(2px);" onclick="_ovCloseEditPanel()"></div>

    <!-- ── Edit Dataset Side Panel ── -->
    <div id="ov-edit-panel" style="
      position:fixed; top:0; right:0; height:100vh; width:260px;
      background:var(--surface); border-left:1px solid var(--border);
      z-index:900; transform:translateX(100%); transition:transform 0.28s cubic-bezier(.4,0,.2,1);
      display:flex; flex-direction:column; box-shadow:-8px 0 32px rgba(0,0,0,0.35);
      overflow:hidden;">

      <div style="padding:1.25rem 1.25rem 1rem; border-bottom:1px solid var(--border);
                  display:flex; align-items:center; justify-content:space-between;">
        <span style="font-family:var(--font-display); font-weight:700; font-size:0.95rem;">
          ✏️ Edit Dataset
        </span>
        <button onclick="_ovCloseEditPanel()" style="background:none; border:none; color:var(--text-muted);
                cursor:pointer; font-size:1.1rem; padding:2px 6px; border-radius:4px;
                transition:color 0.15s;" title="Close">✕</button>
      </div>

      <nav style="flex:1; overflow-y:auto; padding:0.75rem 0;">
        ${[
          { icon: '📊', label: 'Overview Dataset',  action: `_ovCloseEditPanel(); showSection('overview')` },
          { icon: '✏️', label: 'Edit Dataset',       action: `_ovShowEditNotice()` },
          { icon: '✅', label: 'Data Quality',       action: `_ovCloseEditPanel(); showSection('quality'); renderQuality()` },
          { icon: '📐', label: 'Structure',          action: `_ovCloseEditPanel(); showSection('structure'); renderStructure()` },
          { icon: '⚠️', label: 'Missing Values',    action: `_ovCloseEditPanel(); showSection('missing'); renderMissingPanel()` },
          { icon: '🔢', label: 'Value Count',        action: `_ovCloseEditPanel(); showSection('value-counts'); renderValueCounts()` },
          { icon: '🎯', label: 'EDA Accuracy',       action: `_ovCloseEditPanel(); showSection('eda-accuracy'); renderEDAAccuracy()` },
        ].map(item => `
          <div onclick="${item.action}" style="
            display:flex; align-items:center; gap:10px; padding:10px 1.25rem;
            cursor:pointer; font-size:0.85rem; color:var(--text-secondary);
            border-radius:8px; margin:1px 8px; transition:all 0.15s;
            user-select:none;"
            onmouseover="this.style.background='var(--surface-2)'; this.style.color='var(--text)'"
            onmouseout="this.style.background=''; this.style.color='var(--text-secondary)'">
            <span style="width:18px; text-align:center;">${item.icon}</span>
            ${item.label}
          </div>`).join('')}

        <div id="ov-edit-notice" style="display:none; margin:0.75rem 1rem;
             background:var(--accent-dim); border:1px solid var(--accent);
             border-radius:8px; padding:0.85rem; font-size:0.78rem;
             color:var(--text-secondary); line-height:1.6;">
          <strong style="color:var(--accent);">Edit Dataset</strong><br>
          Column rename, type casting, row deletion, and value replacement are coming in <strong>Phase 7 — ETL Pipeline</strong>. 🚀
        </div>
      </nav>

      <div style="padding:1rem 1.25rem; border-top:1px solid var(--border);
                  font-size:0.72rem; color:var(--text-muted); line-height:1.5;">
        Dataset editing tools<br>activate after ETL module.
      </div>
    </div>

    <!-- ── Top Action Bar ── -->
    <div style="display:flex; align-items:center; justify-content:space-between;
                flex-wrap:wrap; gap:0.75rem; margin-bottom:1.25rem;">
      <div>
        <h2 style="font-family:var(--font-display); font-size:1.2rem; font-weight:700;
                   letter-spacing:-0.02em; margin-bottom:2px;">Dataset Overview</h2>
        <span style="font-size:0.78rem; color:var(--text-muted);">
          ${perf.file_name ? escapeHtml(perf.file_name) + ' · ' : ''}
          ${perf.total_time_ms ? 'processed in ' + perf.total_time_ms + ' ms' : ''}
        </span>
      </div>
      <div style="display:flex; gap:8px; align-items:center;">
        <button onclick="ExportManager.exportFullReport()" class="btn-export">⬇ Report</button>
        <button onclick="_ovOpenEditPanel()" style="
          display:inline-flex; align-items:center; gap:6px;
          padding:8px 14px; background:var(--accent); color:#fff; border:none;
          border-radius:var(--radius-sm); font-family:var(--font-body); font-size:0.83rem;
          font-weight:600; cursor:pointer; transition:all 0.2s;"
          onmouseover="this.style.background='#2563eb'"
          onmouseout="this.style.background='var(--accent)'">
          ✏️ Edit Dataset
        </button>
      </div>
    </div>

    <!-- ── Metric Cards Row ── -->
    <div id="ov-cards-row" style="display:grid; grid-template-columns:repeat(auto-fill,minmax(145px,1fr));
         gap:0.85rem; margin-bottom:1.25rem;">

      <!-- Rows -->
      <div class="ov-metric-card" data-drill="rows" onclick="_ovDrill('rows')" title="Click to inspect structure">
        <div class="ov-card-icon">📋</div>
        <div class="ov-card-val" id="ovc-rows">${typeof rows === 'number' ? rows.toLocaleString() : rows}</div>
        <div class="ov-card-lbl">Rows</div>
        <div class="ov-card-hint">↓ view structure</div>
      </div>

      <!-- Columns -->
      <div class="ov-metric-card" data-drill="cols" onclick="_ovDrill('cols')" title="Click to inspect columns">
        <div class="ov-card-icon">📐</div>
        <div class="ov-card-val" id="ovc-cols">${cols}</div>
        <div class="ov-card-lbl">Columns</div>
        <div class="ov-card-hint">↓ view columns</div>
      </div>

      <!-- Missing Cells -->
      <div class="ov-metric-card" data-drill="missing" onclick="_ovDrill('missing')" title="Click to see missing values">
        <div class="ov-card-icon">⚠️</div>
        <div class="ov-card-val" id="ovc-missing" style="color:${missingCells > 0 ? '#f59e0b' : '#10b981'}">
          ${typeof missingCells === 'number' ? missingCells.toLocaleString() : missingCells}
        </div>
        <div class="ov-card-lbl">Missing Cells</div>
        <div class="ov-card-hint">↓ column-wise</div>
      </div>

      <!-- Numeric Columns -->
      <div class="ov-metric-card" data-drill="numeric" onclick="_ovDrill('numeric')" title="Click to view numeric columns">
        <div class="ov-card-icon">🔢</div>
        <div class="ov-card-val" id="ovc-numeric">${numCols.length}</div>
        <div class="ov-card-lbl">Numeric Cols</div>
        <div class="ov-card-hint">↓ view values</div>
      </div>

      <!-- Categorical Columns -->
      <div class="ov-metric-card" data-drill="categorical" onclick="_ovDrill('categorical')" title="Click to view categorical columns">
        <div class="ov-card-icon">🔤</div>
        <div class="ov-card-val" id="ovc-categorical">${catCols.length}</div>
        <div class="ov-card-lbl">Categorical Cols</div>
        <div class="ov-card-hint">↓ view values</div>
      </div>

      <!-- Quality Score -->
      <div class="ov-metric-card" data-drill="quality" onclick="_ovDrill('quality')" title="Click to see score breakdown">
        <div class="ov-card-icon">⭐</div>
        <div class="ov-card-val" id="ovc-quality" style="color:${accColor}">
          ${qualScore != null ? qualScore + '/100' : '—'}
        </div>
        <div class="ov-card-lbl">Quality Score</div>
        <div class="ov-card-hint" style="color:${accColor}">Grade ${grade}</div>
      </div>

    </div>

    <!-- ── Drill-down Panel ── -->
    <div id="ov-drill-panel" style="display:none; background:var(--surface);
         border:1px solid var(--border); border-radius:var(--radius); padding:1.25rem;
         margin-bottom:1.25rem; animation:slideIn 0.2s ease;">
      <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:1rem;">
        <span id="ov-drill-title" style="font-weight:700; font-size:0.9rem;
              font-family:var(--font-display); color:var(--text-secondary);"></span>
        <button onclick="_ovCloseDrill()" style="background:var(--surface-2); border:1px solid var(--border);
                border-radius:6px; color:var(--text-muted); cursor:pointer; padding:3px 10px;
                font-size:0.8rem;">✕ Close</button>
      </div>
      <div id="ov-drill-content"></div>
    </div>

    <!-- ── Dataset View Section ── -->
    <div style="background:var(--surface); border:1px solid var(--border);
         border-radius:var(--radius); overflow:hidden;">

      <!-- View controls header -->
      <div style="padding:0.85rem 1.25rem; border-bottom:1px solid var(--border);
                  display:flex; align-items:center; flex-wrap:wrap; gap:0.75rem;">

        <!-- Mode tabs -->
        <div style="display:flex; background:var(--surface-2); border-radius:8px; padding:3px; gap:2px;">
          ${['head','tail','custom'].map(m => `
            <button id="ov-mode-${m}" onclick="_ovSetMode('${m}')" style="
              padding:5px 12px; border:none; border-radius:6px; font-size:0.8rem;
              font-family:var(--font-body); cursor:pointer; font-weight:500;
              transition:all 0.15s;
              background:${_ovViewMode===m ? 'var(--accent)' : 'transparent'};
              color:${_ovViewMode===m ? '#fff' : 'var(--text-muted)'};">
              ${m.charAt(0).toUpperCase()+m.slice(1)}
            </button>`).join('')}
        </div>

        <!-- Percentage slice buttons (hidden for custom mode) -->
        <div id="ov-pct-btns" style="display:flex; gap:4px; ${_ovViewMode==='custom'?'visibility:hidden':''}">
          ${[25,50,75,100].map(p => `
            <button onclick="_ovSetPct(${p})" style="
              padding:5px 10px; border:1px solid ${_ovViewPct===p?'var(--accent)':'var(--border)'};
              border-radius:6px; font-size:0.78rem; font-family:var(--font-body);
              background:${_ovViewPct===p?'var(--accent-dim)':'var(--surface-2)'};
              color:${_ovViewPct===p?'var(--accent)':'var(--text-muted)'};
              cursor:pointer; transition:all 0.15s;">${p}%</button>`).join('')}
        </div>

        <!-- Custom inputs (shown only in custom mode) -->
        <div id="ov-custom-inputs" style="display:${_ovViewMode==='custom'?'flex':'none'}; gap:8px; align-items:center;">
          <label style="font-size:0.78rem; color:var(--text-muted);">Head</label>
          <input type="number" id="ov-custom-head" value="${_ovCustomHead}" min="1" max="500"
                 style="width:64px; padding:5px 8px; background:var(--surface-2); border:1px solid var(--border);
                        border-radius:6px; color:var(--text); font-size:0.8rem; text-align:center;"
                 onchange="_ovCustomHead=+this.value; _ovRenderTable()">
          <label style="font-size:0.78rem; color:var(--text-muted);">Tail</label>
          <input type="number" id="ov-custom-tail" value="${_ovCustomTail}" min="0" max="500"
                 style="width:64px; padding:5px 8px; background:var(--surface-2); border:1px solid var(--border);
                        border-radius:6px; color:var(--text); font-size:0.8rem; text-align:center;"
                 onchange="_ovCustomTail=+this.value; _ovRenderTable()">
          <button onclick="_ovRenderTable()" style="padding:5px 12px; background:var(--accent); color:#fff;
                  border:none; border-radius:6px; font-size:0.78rem; cursor:pointer;">Apply</button>
        </div>

        <!-- Spacer -->
        <div style="flex:1;"></div>

        <!-- Search & Export -->
        <input type="text" id="ov-col-filter" placeholder="Filter columns or values…"
               style="padding:6px 10px; background:var(--surface-2); border:1px solid var(--border);
                      border-radius:6px; color:var(--text); font-size:0.8rem; width:190px;"
               oninput="_ovColFilter=this.value; _ovRenderTable()">
        <button onclick="ExportManager.exportTableCSV('ov-data-table','dataset_view')"
                class="btn-export" style="white-space:nowrap;">⬇ CSV</button>
      </div>

      <!-- Table meta info -->
      <div id="ov-table-meta" style="padding:0.5rem 1.25rem; font-size:0.75rem;
           color:var(--text-muted); font-family:var(--font-mono);
           border-bottom:1px solid var(--border); background:var(--surface-2);"></div>

      <!-- Table -->
      <div id="ov-table-wrap" style="overflow-x:auto; max-height:520px; overflow-y:auto;">
        <div class="empty-state" style="padding:3rem;"><p>Loading dataset…</p></div>
      </div>

    </div>
  `;

  // Inject styles for metric cards
  _ovInjectStyles();

  // Initial table render
  _ovRenderTable();
}

// ── Inject card styles once ───────────────────────────────────────────────────
function _ovInjectStyles() {
  if (document.getElementById('ov-styles')) return;
  const s = document.createElement('style');
  s.id = 'ov-styles';
  s.textContent = `
    .ov-metric-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 1rem;
      text-align: center;
      cursor: pointer;
      transition: border-color 0.18s, box-shadow 0.18s, transform 0.15s;
      user-select: none;
      position: relative;
    }
    .ov-metric-card:hover {
      border-color: var(--accent);
      box-shadow: 0 0 0 2px var(--accent-dim);
      transform: translateY(-2px);
    }
    .ov-metric-card.active {
      border-color: var(--accent);
      background: var(--accent-dim);
    }
    .ov-card-icon  { font-size: 1.4rem; margin-bottom: 0.4rem; }
    .ov-card-val   { font-family: var(--font-mono); font-size: 1.35rem;
                     font-weight: 600; color: var(--text); margin-bottom: 0.2rem; }
    .ov-card-lbl   { font-size: 0.72rem; color: var(--text-muted);
                     text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.15rem; }
    .ov-card-hint  { font-size: 0.68rem; color: var(--accent); opacity: 0; transition: opacity 0.15s; }
    .ov-metric-card:hover .ov-card-hint { opacity: 1; }
    .ov-col-tag {
      display:inline-flex; align-items:center; gap:5px;
      padding:3px 9px; border-radius:20px; font-size:0.75rem; font-weight:600;
      cursor:default;
    }
    .ov-col-tag.numeric      { background:var(--accent-dim);        color:var(--accent); }
    .ov-col-tag.categorical  { background:var(--accent-2-dim);       color:var(--accent-2); }
    .ov-sort-btn { cursor:pointer; opacity:0.5; font-size:0.7rem; margin-left:3px; }
    .ov-sort-btn:hover { opacity:1; }
    @keyframes slideIn {
      from { opacity:0; transform:translateY(-8px); }
      to   { opacity:1; transform:none; }
    }
  `;
  document.head.appendChild(s);
}

// ── Edit panel open / close ───────────────────────────────────────────────────
function _ovOpenEditPanel() {
  _ovEditPanelOpen = true;
  const panel   = document.getElementById('ov-edit-panel');
  const overlay = document.getElementById('ov-edit-overlay');
  if (panel)   panel.style.transform   = 'translateX(0)';
  if (overlay) overlay.style.display   = 'block';
}

function _ovCloseEditPanel() {
  _ovEditPanelOpen = false;
  const panel   = document.getElementById('ov-edit-panel');
  const overlay = document.getElementById('ov-edit-overlay');
  if (panel)   panel.style.transform   = 'translateX(100%)';
  if (overlay) overlay.style.display   = 'none';
  const notice = document.getElementById('ov-edit-notice');
  if (notice) notice.style.display = 'none';
}

function _ovShowEditNotice() {
  const notice = document.getElementById('ov-edit-notice');
  if (notice) notice.style.display = notice.style.display === 'block' ? 'none' : 'block';
}

// ── Drill-down logic ──────────────────────────────────────────────────────────
function _ovDrill(type) {
  const d      = globalData;
  if (!d) return;

  const panel = document.getElementById('ov-drill-panel');
  const title = document.getElementById('ov-drill-title');
  const body  = document.getElementById('ov-drill-content');
  if (!panel || !title || !body) return;

  // Toggle off if same card
  if (_ovDrillActive === type) {
    _ovCloseDrill();
    return;
  }
  _ovDrillActive = type;

  // Highlight active card
  document.querySelectorAll('.ov-metric-card').forEach(c =>
    c.classList.toggle('active', c.dataset.drill === type));

  panel.style.display = 'block';

  const ov   = d.overview         || {};
  const ma   = d.missing_analysis || {};
  const dq   = d.data_quality     || {};
  const st   = d.statistics       || {};
  const vc   = d.value_counts     || {};
  const acc  = d.eda_accuracy      || {};
  const nu   = d.nunique           || {};

  switch (type) {

    // ── Rows → show row count + date/time info ────────────────────────────
    case 'rows': {
      title.textContent = '📋 Row Information';
      const dateCols = (ov.datetime_columns || []);
      body.innerHTML = `
        <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(180px,1fr)); gap:0.75rem;">
          ${_drillCard('Total Rows', (ov.rows || 0).toLocaleString(), '📋')}
          ${_drillCard('Columns', ov.columns || 0, '📐')}
          ${_drillCard('Duplicates', (dq.duplicates || 0).toLocaleString(), '🔁', dq.duplicates > 0 ? '#f59e0b' : '#10b981')}
          ${_drillCard('DateTime Cols', dateCols.length, '📅')}
        </div>
        ${dateCols.length ? `
          <div style="margin-top:1rem;">
            <div style="font-size:0.75rem; font-weight:600; color:var(--text-muted);
                        letter-spacing:0.06em; margin-bottom:0.5rem;">DATE / TIME COLUMNS</div>
            <div style="display:flex; flex-wrap:wrap; gap:6px;">
              ${dateCols.map(c => `<span class="ov-col-tag numeric">${escapeHtml(c)}</span>`).join('')}
            </div>
          </div>` : ''}
        ${(ov.date_formats && Object.keys(ov.date_formats).length) ? `
          <div style="margin-top:0.75rem;">
            <div style="font-size:0.75rem; font-weight:600; color:var(--text-muted);
                        letter-spacing:0.06em; margin-bottom:0.5rem;">DETECTED DATE FORMATS</div>
            <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(240px,1fr)); gap:4px;">
              ${Object.entries(ov.date_formats).map(([col, fmt]) =>
                `<div style="font-size:0.78rem; padding:4px 8px; background:var(--surface-2);
                             border-radius:5px; font-family:var(--font-mono);">
                   <span style="color:var(--text-secondary);">${escapeHtml(col)}</span>
                   <span style="color:var(--text-muted);"> → ${escapeHtml(fmt)}</span>
                 </div>`
              ).join('')}
            </div>
          </div>` : ''}
      `;
      break;
    }

    // ── Cols → dataset structure table ───────────────────────────────────
    case 'cols': {
      title.textContent = '📐 Column Structure';
      const numC  = new Set(ov.numeric_columns     || []);
      const catC  = new Set(ov.categorical_columns || []);
      const dateC = new Set(ov.datetime_columns    || []);
      const allC  = [...numC, ...catC, ...dateC];
      body.innerHTML = `
        <div style="overflow-x:auto; max-height:320px; overflow-y:auto;">
          <table class="data-table" style="min-width:500px;">
            <thead><tr>
              <th>#</th><th>Column</th><th>Type</th>
              <th>Unique</th><th>Summary</th>
            </tr></thead>
            <tbody>
              ${allC.map((col, i) => {
                const dtype = dateC.has(col) ? 'datetime' : catC.has(col) ? 'categorical' : 'numeric';
                const s     = st[col] || {};
                const uniq  = nu[col] ?? '—';
                const summ  = s.mean != null
                  ? `μ=${s.mean} σ=${s.std}`
                  : (vc[col] ? Object.keys(vc[col]).slice(0,3).join(', ') : '—');
                return `<tr>
                  <td style="color:var(--text-muted); font-family:var(--font-mono);">${i+1}</td>
                  <td style="font-weight:600;">${escapeHtml(col)}</td>
                  <td><span class="dtype-badge dtype-${dtype}">${dtype}</span></td>
                  <td style="font-family:var(--font-mono);">${typeof uniq==='number'?uniq.toLocaleString():uniq}</td>
                  <td style="font-size:0.75rem; color:var(--text-muted); font-family:var(--font-mono);">${escapeHtml(String(summ))}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`;
      break;
    }

    // ── Missing cells → column-wise breakdown ─────────────────────────────
    case 'missing': {
      title.textContent = '⚠️ Missing Values — Column Breakdown';
      const before = ma.before || [];
      if (!before.length) {
        body.innerHTML = `<div style="text-align:center; padding:2rem; color:#10b981; font-weight:600;">
          ✅ No missing values — dataset is clean!
        </div>`;
      } else {
        body.innerHTML = `
          <div style="overflow-x:auto; max-height:320px; overflow-y:auto;">
            <table class="data-table">
              <thead><tr><th>Column</th><th>Type</th><th>Missing</th><th>%</th><th>Strategy Used</th></tr></thead>
              <tbody>
                ${before.map(col => {
                  const pct   = col.missing_pct || 0;
                  const color = pct > 50 ? '#ef4444' : pct > 20 ? '#f59e0b' : '#10b981';
                  const report = (ma.after || []).find(a => a.col === col.col) || {};
                  return `<tr>
                    <td style="font-weight:600;">${escapeHtml(col.col)}</td>
                    <td><span class="dtype-badge dtype-${col.col_type?.toLowerCase()||'object'}">${col.col_type||'—'}</span></td>
                    <td style="font-family:var(--font-mono); color:${color};">${col.missing_count.toLocaleString()}</td>
                    <td>
                      <div class="pct-bar-wrap">
                        <div class="pct-bar" style="width:${Math.min(pct,100)}%; background:${color};"></div>
                        <span style="color:${color};">${pct}%</span>
                      </div>
                    </td>
                    <td style="font-size:0.75rem; color:var(--text-muted);">${escapeHtml(report.strategy||col.col_type||'—')}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`;
      }
      break;
    }

    // ── Numeric → per-column distribution ────────────────────────────────
    case 'numeric': {
      title.textContent = '🔢 Numeric Columns — Distribution';
      const numCols = ov.numeric_columns || [];
      if (!numCols.length) {
        body.innerHTML = '<div style="color:var(--text-muted); font-size:0.85rem;">No numeric columns found.</div>';
      } else {
        body.innerHTML = `
          <div style="overflow-x:auto; max-height:340px; overflow-y:auto;">
            <table class="data-table" style="min-width:640px;">
              <thead><tr>
                <th>Column</th><th>Mean</th><th>Median</th><th>Std Dev</th>
                <th>Min</th><th>Max</th><th>Skewness</th><th>Non-Null</th>
              </tr></thead>
              <tbody>
                ${numCols.map(col => {
                  const s   = st[col] || {};
                  const skew = s.skewness;
                  const skewColor = skew != null && Math.abs(skew) > 1 ? '#f59e0b' : '#10b981';
                  return `<tr>
                    <td><span class="ov-col-tag numeric">${escapeHtml(col)}</span></td>
                    <td style="font-family:var(--font-mono);">${s.mean ?? '—'}</td>
                    <td style="font-family:var(--font-mono);">${s.median ?? '—'}</td>
                    <td style="font-family:var(--font-mono);">${s.std ?? '—'}</td>
                    <td style="font-family:var(--font-mono);">${s.min ?? '—'}</td>
                    <td style="font-family:var(--font-mono);">${s.max ?? '—'}</td>
                    <td style="font-family:var(--font-mono); color:${skewColor};">${skew ?? '—'}</td>
                    <td style="font-family:var(--font-mono);">${(s.non_null_count ?? '—').toLocaleString?.() ?? s.non_null_count}</td>
                  </tr>`;
                }).join('')}
              </tbody>
            </table>
          </div>`;
      }
      break;
    }

    // ── Categorical → unique values per column ────────────────────────────
    case 'categorical': {
      title.textContent = '🔤 Categorical Columns — Unique Values';
      const catCols = ov.categorical_columns || [];
      if (!catCols.length) {
        body.innerHTML = '<div style="color:var(--text-muted); font-size:0.85rem;">No categorical columns found.</div>';
      } else {
        body.innerHTML = `
          <div style="display:flex; flex-direction:column; gap:0.75rem; max-height:360px; overflow-y:auto;">
            ${catCols.map(col => {
              const counts  = vc[col] || {};
              const entries = Object.entries(counts).slice(0, 10);
              const uniq    = nu[col] ?? entries.length;
              return `
                <div style="background:var(--surface-2); border:1px solid var(--border);
                            border-radius:8px; padding:0.85rem;">
                  <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:0.5rem;">
                    <span class="ov-col-tag categorical">${escapeHtml(col)}</span>
                    <span style="font-size:0.72rem; color:var(--text-muted);">${uniq} unique</span>
                  </div>
                  <div style="display:flex; flex-wrap:wrap; gap:5px;">
                    ${entries.map(([val, cnt]) =>
                      `<span style="display:inline-flex; align-items:center; gap:4px; padding:2px 8px;
                                    border-radius:12px; font-size:0.73rem; background:var(--surface);
                                    border:1px solid var(--border); color:var(--text-secondary);">
                        ${escapeHtml(String(val))}
                        <span style="color:var(--text-muted);">${cnt}</span>
                       </span>`).join('')}
                    ${Object.keys(counts).length > 10
                      ? `<span style="font-size:0.72rem; color:var(--text-muted); padding:2px 6px;">
                           +${Object.keys(counts).length - 10} more…</span>` : ''}
                  </div>
                </div>`;
            }).join('')}
          </div>`;
      }
      break;
    }

    // ── Quality Score → breakdown ─────────────────────────────────────────
    case 'quality': {
      title.textContent = '⭐ Quality Score — Breakdown';
      const dims = [
        { key: 'completeness', label: 'Completeness', w: '25%', icon: '📋' },
        { key: 'validity',     label: 'Validity',     w: '20%', icon: '✅' },
        { key: 'consistency',  label: 'Consistency',  w: '20%', icon: '🔗' },
        { key: 'uniqueness',   label: 'Uniqueness',   w: '20%', icon: '🔑' },
        { key: 'integrity',    label: 'Integrity',    w: '15%', icon: '🛡' },
      ];
      body.innerHTML = `
        <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(160px,1fr)); gap:0.75rem; margin-bottom:1rem;">
          ${dims.map(dim => {
            const v = acc[dim.key];
            const c = _qColor(v);
            return `<div style="background:var(--surface-2); border:1px solid var(--border);
                                border-radius:8px; padding:0.85rem; text-align:center;">
              <div style="font-size:1rem; margin-bottom:0.3rem;">${dim.icon}</div>
              <div style="font-size:1.2rem; font-weight:700; color:${c}; font-family:var(--font-mono);">
                ${v != null ? v + '%' : '—'}
              </div>
              <div style="font-size:0.72rem; color:var(--text-muted); margin:2px 0;">${dim.label}</div>
              <div style="font-size:0.67rem; color:var(--text-muted);">weight ${dim.w}</div>
              <div style="height:4px; border-radius:2px; background:var(--border); overflow:hidden; margin-top:6px;">
                <div style="height:100%; width:${v||0}%; background:${c};"></div>
              </div>
            </div>`;
          }).join('')}
        </div>
        <div style="background:var(--surface-2); border-radius:8px; padding:0.85rem; font-size:0.8rem;
                    color:var(--text-secondary); line-height:1.7; border:1px solid var(--border);">
          ${(acc.issues || []).map(i => `<div>⚠ ${escapeHtml(i)}</div>`).join('') ||
            '<div style="color:#10b981;">✓ No issues detected</div>'}
        </div>
        <div style="margin-top:0.5rem; text-align:right;">
          <button onclick="_ovCloseDrill(); showSection('eda-accuracy'); renderEDAAccuracy()"
                  style="font-size:0.78rem; color:var(--accent); background:none; border:none;
                         cursor:pointer; text-decoration:underline;">
            View full EDA Accuracy report →
          </button>
        </div>`;
      break;
    }
  }
}

function _drillCard(label, value, icon, color = 'var(--text)') {
  return `<div style="background:var(--surface-2); border:1px solid var(--border);
               border-radius:8px; padding:1rem; text-align:center;">
    <div style="font-size:1.2rem; margin-bottom:0.3rem;">${icon}</div>
    <div style="font-family:var(--font-mono); font-size:1.2rem; font-weight:600; color:${color};">${value}</div>
    <div style="font-size:0.72rem; color:var(--text-muted);">${label}</div>
  </div>`;
}

function _ovCloseDrill() {
  _ovDrillActive = null;
  const panel = document.getElementById('ov-drill-panel');
  if (panel) panel.style.display = 'none';
  document.querySelectorAll('.ov-metric-card').forEach(c => c.classList.remove('active'));
}

// ── View mode helpers ─────────────────────────────────────────────────────────
function _ovSetMode(mode) {
  _ovViewMode = mode;
  // Update tab buttons
  ['head','tail','custom'].forEach(m => {
    const btn = document.getElementById('ov-mode-' + m);
    if (btn) {
      btn.style.background = m === mode ? 'var(--accent)' : 'transparent';
      btn.style.color      = m === mode ? '#fff' : 'var(--text-muted)';
    }
  });
  // Show/hide pct buttons and custom inputs
  const pctRow   = document.getElementById('ov-pct-btns');
  const custRow  = document.getElementById('ov-custom-inputs');
  if (pctRow)  pctRow.style.visibility  = mode === 'custom' ? 'hidden' : 'visible';
  if (custRow) custRow.style.display    = mode === 'custom' ? 'flex' : 'none';
  _ovRenderTable();
}

function _ovSetPct(pct) {
  _ovViewPct = pct;
  [25,50,75,100].forEach(p => {
    const btns = document.querySelectorAll(`[onclick="_ovSetPct(${p})"]`);
    btns.forEach(b => {
      b.style.borderColor  = p === pct ? 'var(--accent)' : 'var(--border)';
      b.style.background   = p === pct ? 'var(--accent-dim)' : 'var(--surface-2)';
      b.style.color        = p === pct ? 'var(--accent)' : 'var(--text-muted)';
    });
  });
  _ovRenderTable();
}

// ── Render table based on current mode/state ──────────────────────────────────
function _ovRenderTable() {
  const d = globalData;
  if (!d) return;

  const wrap = document.getElementById('ov-table-wrap');
  const meta = document.getElementById('ov-table-meta');
  if (!wrap) return;

  const slices = d.dataset_slices || {};
  let rows = [];

  if (_ovViewMode === 'head') {
    rows = slices.head?.[String(_ovViewPct)] || slices.head?.['100'] || [];
  } else if (_ovViewMode === 'tail') {
    rows = slices.tail?.[String(_ovViewPct)] || slices.tail?.['100'] || [];
  } else if (_ovViewMode === 'custom') {
    // head N rows + tail M rows (combined, de-duplicated by position)
    const allRows = slices.head?.['100'] || [];
    const total   = allRows.length;
    const headN   = Math.min(_ovCustomHead, total);
    const tailN   = Math.min(_ovCustomTail, total - headN);
    rows = [
      ...allRows.slice(0, headN).map((r,i) => ({ ...r, _section: `head[${i+1}]` })),
      ...(tailN > 0 ? allRows.slice(total - tailN).map((r,i) => ({ ...r, _section: `tail[${i+1}]` })) : []),
    ];
  }

  // Column filter
  const q = (_ovColFilter || '').toLowerCase().trim();
  let headers = rows.length > 0 ? Object.keys(rows[0]).filter(h => h !== '_section') : [];

  if (q) {
    // Filter columns by name first
    const colMatch = headers.filter(h => h.toLowerCase().includes(q));
    if (colMatch.length > 0) {
      headers = colMatch;
    } else {
      // Filter rows by value
      rows = rows.filter(r => headers.some(h => String(r[h] ?? '').toLowerCase().includes(q)));
    }
  }

  if (rows.length === 0 || headers.length === 0) {
    wrap.innerHTML = '<div class="empty-state" style="padding:3rem;"><p>No rows match your filter.</p></div>';
    if (meta) meta.textContent = '';
    return;
  }

  if (meta) {
    const totalCols = Object.keys(rows[0]).filter(h => h !== '_section').length;
    meta.textContent = `Showing ${rows.length.toLocaleString()} rows · ${headers.length} of ${totalCols} columns` +
      (_ovViewMode === 'custom' ? ` (Head ${_ovCustomHead} + Tail ${_ovCustomTail})` : ` · ${_ovViewMode} ${_ovViewPct}%`);
  }

  const hasSection = _ovViewMode === 'custom';

  wrap.innerHTML = `
    <table class="data-table" id="ov-data-table" style="min-width:max-content;">
      <thead>
        <tr>
          ${hasSection ? '<th style="background:var(--surface-2); color:var(--text-muted); font-size:0.7rem;">Section</th>' : ''}
          ${headers.map(h => `
            <th style="white-space:nowrap; cursor:pointer;"
                onclick="_ovSortBy('${h.replace(/'/g,"\\'")}')">
              ${escapeHtml(h)}
              <span class="ov-sort-btn">${_ovSort.col===h ? (_ovSort.dir==='asc'?'↑':'↓') : '⇅'}</span>
            </th>`).join('')}
        </tr>
      </thead>
      <tbody>
        ${rows.map((row, ri) => {
          const isTail = hasSection && String(row._section||'').startsWith('tail');
          return `<tr style="${isTail ? 'border-top:2px solid var(--accent-dim);' : ''}">
            ${hasSection ? `<td style="font-family:var(--font-mono); font-size:0.7rem; color:${isTail?'var(--accent-2)':'var(--text-muted)'};">${escapeHtml(String(row._section||''))}</td>` : ''}
            ${headers.map(h => `<td title="${escapeHtml(String(row[h]??''))}">${escapeHtml(String(row[h] ?? ''))}</td>`).join('')}
          </tr>`;
        }).join('')}
      </tbody>
    </table>`;
}

// ── Sort ─────────────────────────────────────────────────────────────────────
function _ovSortBy(col) {
  if (_ovSort.col === col) {
    _ovSort.dir = _ovSort.dir === 'asc' ? 'desc' : 'asc';
  } else {
    _ovSort = { col, dir: 'asc' };
  }
  // Sort the slice
  const d = globalData;
  if (!d) return;
  const slices = d.dataset_slices || {};
  const key    = _ovViewMode === 'tail' ? 'tail' : 'head';
  const arr    = slices[key]?.[String(_ovViewPct)] || slices[key]?.['100'] || [];
  arr.sort((a, b) => {
    const av = a[col], bv = b[col];
    if (av == null && bv == null) return 0;
    if (av == null) return 1;
    if (bv == null) return -1;
    const cmp = typeof av === 'number' && typeof bv === 'number'
      ? av - bv
      : String(av).localeCompare(String(bv));
    return _ovSort.dir === 'asc' ? cmp : -cmp;
  });
  _ovRenderTable();
}

// ═══════════════════════════════════════════════════════════════════════════════
//  DATA QUALITY
// ═══════════════════════════════════════════════════════════════════════════════

function renderQuality(data) {
  const container = document.getElementById('quality-content');
  if (!container) return;
  const noData = requireData('quality');
  if (noData) { container.innerHTML = noData; return; }

  const d      = data || globalData;
  const dq     = d.data_quality     || {};
  const ma     = d.missing_analysis || {};
  const acc    = d.eda_accuracy      || {};
  const before = ma.before          || [];

  const edaAcc      = acc.eda_accuracy;
  const grade       = acc.grade    || '—';
  const mlReady     = acc.ml_ready;
  const issues      = acc.issues      || [];
  const suggestions = acc.suggestions || [];
  const dims = [
    { key: 'completeness', label: 'Completeness', weight: '25%', icon: '📋' },
    { key: 'validity',     label: 'Validity',     weight: '20%', icon: '✅' },
    { key: 'consistency',  label: 'Consistency',  weight: '20%', icon: '🔗' },
    { key: 'uniqueness',   label: 'Uniqueness',   weight: '20%', icon: '🔑' },
    { key: 'integrity',    label: 'Integrity',    weight: '15%', icon: '🛡' },
  ];

  const accColor = _qColor(edaAcc);

  const dimRows = dims.map(dim => {
    const val = acc[dim.key];
    const pct = val != null ? val : 0;
    const color = _qColor(val);
    return `
      <div style="display:flex; align-items:center; gap:0.75rem; padding:0.5rem 0;
                  border-bottom:1px solid var(--border,rgba(255,255,255,0.06));">
        <span style="font-size:1rem; width:22px; text-align:center;">${dim.icon}</span>
        <div style="flex:1; min-width:0;">
          <div style="display:flex; justify-content:space-between; margin-bottom:4px;">
            <span style="font-size:0.8rem; font-weight:600; color:var(--text-secondary);">${dim.label}</span>
            <span style="font-size:0.8rem; font-weight:700; color:${color};">${val != null ? val + '%' : '—'}</span>
          </div>
          <div style="height:5px; border-radius:3px; background:var(--surface-2,rgba(255,255,255,0.08)); overflow:hidden;">
            <div style="height:100%; width:${pct}%; background:${color}; border-radius:3px; transition:width 0.6s ease;"></div>
          </div>
        </div>
        <span style="font-size:0.7rem; color:var(--text-muted); min-width:28px; text-align:right;">${dim.weight}</span>
      </div>`;
  }).join('');

  const issuesList = issues.length
    ? issues.map(i => `<li style="font-size:0.78rem; color:#f59e0b; margin-bottom:3px;">⚠ ${escapeHtml(i)}</li>`).join('')
    : '<li style="font-size:0.78rem; color:#10b981;">✓ No issues detected</li>';

  const suggList = suggestions.length
    ? suggestions.map(s => `<li style="font-size:0.78rem; color:var(--text-secondary); margin-bottom:3px;">→ ${escapeHtml(s)}</li>`).join('')
    : '';

  const missingTableRows = before.map(col => `
    <tr>
      <td>${escapeHtml(col.col)}</td>
      <td>${escapeHtml(col.col_type || '—')}</td>
      <td>${col.missing_count.toLocaleString()}</td>
      <td>
        <div class="pct-bar-wrap">
          <div class="pct-bar" style="width:${Math.min(col.missing_pct, 100)}%;
            background:${col.missing_pct > 50 ? '#ef4444' : col.missing_pct > 20 ? '#f59e0b' : '#10b981'}">
          </div>
          <span>${col.missing_pct}%</span>
        </div>
      </td>
    </tr>`).join('');

  container.innerHTML = `
    <div style="display:grid; grid-template-columns:1fr 1fr; gap:1rem; margin-bottom:1.5rem;">
      <div class="stat-card" style="padding:1.25rem; grid-row:span 2;">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:0.75rem;">
          <span style="font-size:0.82rem; font-weight:600; color:var(--text-secondary); letter-spacing:0.04em;">EDA ACCURACY</span>
          <span style="font-size:0.72rem; font-weight:600; padding:3px 8px; border-radius:4px;
                       background:${accColor}22; color:${accColor};">Grade ${grade}</span>
        </div>
        <div style="font-size:2.8rem; font-weight:800; color:${accColor}; line-height:1; margin-bottom:0.4rem;">
          ${edaAcc != null ? edaAcc + '%' : '—'}
        </div>
        <div style="height:8px; border-radius:4px; background:var(--surface-2,rgba(255,255,255,0.08)); overflow:hidden; margin-bottom:0.5rem;">
          <div style="height:100%; width:${edaAcc ?? 0}%; background:${accColor}; border-radius:4px; transition:width 0.8s ease;"></div>
        </div>
        <div style="font-size:0.72rem; color:${mlReady ? '#10b981' : '#ef4444'}; font-weight:600; margin-bottom:1rem;">
          ${mlReady ? '✓ ML / DL / AI Ready' : '✗ Needs data cleaning before ML'}
        </div>
        <div style="margin-bottom:1rem;">${dimRows}</div>
        <div style="margin-bottom:0.75rem;">
          <div style="font-size:0.75rem; font-weight:600; color:var(--text-muted); margin-bottom:0.35rem; letter-spacing:0.04em;">ISSUES DETECTED</div>
          <ul style="margin:0; padding-left:1rem; list-style:disc;">${issuesList}</ul>
        </div>
        ${suggestions.length ? `<div>
          <div style="font-size:0.75rem; font-weight:600; color:var(--text-muted); margin-bottom:0.35rem; letter-spacing:0.04em;">SUGGESTIONS</div>
          <ul style="margin:0; padding-left:1rem; list-style:none;">${suggList}</ul>
        </div>` : ''}
      </div>
      <div class="stat-card"><div class="stat-icon">⭐</div><div class="stat-value">${dq.quality_score ?? '—'}</div><div class="stat-label">Quality Score</div></div>
      <div class="stat-card"><div class="stat-icon">🔁</div><div class="stat-value">${(dq.duplicates ?? '—').toLocaleString?.() ?? dq.duplicates}</div><div class="stat-label">Duplicates</div></div>
      <div class="stat-card"><div class="stat-icon">📉</div><div class="stat-value">${Object.keys(dq.outliers || {}).length}</div><div class="stat-label">Cols with Outliers</div></div>
      <div class="stat-card"><div class="stat-icon">⚠️</div><div class="stat-value">${acc.missing_pct != null ? acc.missing_pct + '%' : '—'}</div><div class="stat-label">Missing %</div></div>
      <div class="stat-card"><div class="stat-icon">🔄</div><div class="stat-value">${acc.duplicate_pct != null ? acc.duplicate_pct + '%' : '—'}</div><div class="stat-label">Duplicate %</div></div>
    </div>
    <div class="section-toolbar" style="margin-top:0.5rem;">
      <input type="text" class="search-input" placeholder="Search columns…"
             oninput="filterTable('quality-table', this.value)">
      <button class="btn-export" onclick="ExportManager.exportTableCSV('quality-table','data_quality')">⬇ Export CSV</button>
    </div>
    <div class="table-wrap">
      <table id="quality-table" class="data-table">
        <thead><tr><th>Column</th><th>Type</th><th>Missing Count</th><th>Missing %</th></tr></thead>
        <tbody>${missingTableRows || '<tr><td colspan="4" class="empty-cell">No missing values — clean dataset ✅</td></tr>'}</tbody>
      </table>
    </div>
  `;
}

// ─── Structure ────────────────────────────────────────────────────────────────

function renderStructure(data) {
  const container = document.getElementById('structure-content');
  if (!container) return;
  const noData = requireData('structure');
  if (noData) { container.innerHTML = noData; return; }

  const d   = data || globalData;
  const ov  = d.overview   || {};
  const st  = d.statistics || {};
  const nu  = d.nunique    || {};

  const numCols  = new Set(ov.numeric_columns     || []);
  const catCols  = new Set(ov.categorical_columns || []);
  const dateCols = new Set(ov.datetime_columns    || []);
  const allCols  = [...numCols, ...catCols, ...dateCols];

  const rows = allCols.map(col => {
    let dtype = dateCols.has(col) ? 'datetime' : catCols.has(col) ? 'object' : 'numeric';
    const stats  = st[col] || {};
    const unique = nu[col] ?? '—';
    const sample = stats.mean != null
      ? `mean=${stats.mean}, std=${stats.std}`
      : '—';
    return `
      <tr>
        <td>${escapeHtml(col)}</td>
        <td><span class="dtype-badge dtype-${dtype}">${dtype}</span></td>
        <td>${typeof unique === 'number' ? unique.toLocaleString() : unique}</td>
        <td class="sample-cell">${escapeHtml(sample)}</td>
      </tr>`;
  }).join('');

  container.innerHTML = `
    <div class="section-toolbar">
      <input type="text" class="search-input" placeholder="Search columns…"
             oninput="filterTable('structure-table', this.value)">
      <button class="btn-export" onclick="ExportManager.exportTableCSV('structure-table','structure')">⬇ Export CSV</button>
    </div>
    <div class="table-wrap">
      <table id="structure-table" class="data-table">
        <thead><tr><th>Column</th><th>Data Type</th><th>Unique Values</th><th>Summary</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4" class="empty-cell">No structure data available</td></tr>'}</tbody>
      </table>
    </div>
  `;
}

// ─── View Dataset (legacy section — kept intact) ──────────────────────────────

let _vdMode        = 'head';
let _vdSlice       = 100;
let _vdSearchQuery = '';

function initViewDataset(data) {
  const d = data || globalData;
  if (!d) return;
  renderVDTable(d);

  document.getElementById('vd-mode-select')?.addEventListener('change', function() {
    _vdMode = this.value; renderVDTable(d);
  });
  document.getElementById('vd-slice-select')?.addEventListener('change', function() {
    _vdSlice = parseInt(this.value); renderVDTable(d);
  });
  document.getElementById('vd-search')?.addEventListener('input', function() {
    _vdSearchQuery = this.value.toLowerCase(); renderVDTable(d);
  });
}

function renderVDTable(data) {
  const container = document.getElementById('vd-table-wrap');
  if (!container) return;

  const d      = data || globalData;
  const slices = d.dataset_slices || {};
  let rows     = [];

  if (_vdMode === 'head')    rows = slices.head?.[String(_vdSlice)] || slices.head?.['100'] || [];
  else if (_vdMode === 'tail')    rows = slices.tail?.[String(_vdSlice)] || slices.tail?.['100'] || [];
  else if (_vdMode === 'missing') rows = slices.missing || [];
  else rows = slices.head?.['100'] || [];

  if (_vdSearchQuery && rows.length > 0) {
    rows = rows.filter(row =>
      Object.values(row).some(v => String(v ?? '').toLowerCase().includes(_vdSearchQuery))
    );
  }

  if (rows.length === 0) {
    container.innerHTML = '<div class="empty-state"><p>No rows to display.</p></div>';
    return;
  }

  const headers = Object.keys(rows[0]);
  container.innerHTML = `
    <div class="table-meta">Showing ${rows.length.toLocaleString()} rows · ${headers.length} columns</div>
    <div class="table-scroll">
      <table class="data-table vd-table" id="vd-table">
        <thead><tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
        <tbody>
          ${rows.map(row =>
            `<tr>${headers.map(h => `<td>${escapeHtml(String(row[h] ?? ''))}</td>`).join('')}</tr>`
          ).join('')}
        </tbody>
      </table>
    </div>
    <button class="btn-export" style="margin-top:1rem"
            onclick="ExportManager.exportTableCSV('vd-table','dataset_view')">⬇ Export CSV</button>
  `;
}

// ─── Charts ───────────────────────────────────────────────────────────────────

let _chartInstances = {};

function renderCharts(data) {
  const container = document.getElementById('charts-content');
  if (!container) return;
  const noData = requireData('charts');
  if (noData) { container.innerHTML = noData; return; }

  const d    = data || globalData;
  const viz  = d.visualization || {};
  const hist = viz.histograms   || {};
  const box  = viz.boxplots     || {};

  const charts = [];
  Object.entries(hist).forEach(([col, h]) => {
    charts.push({ type: 'bar', title: `${col} — Histogram`, column: col,
      labels: (h.bins || []).map(b => b.toFixed(2)), data: h.counts || [] });
  });
  Object.entries(box).forEach(([col, b]) => {
    charts.push({ type: 'bar', title: `${col} — Box Summary`, column: col,
      labels: ['Min','Q1','Median','Mean','Q3','Max'],
      data: [b.min, b.q1, b.median, b.mean, b.q3, b.max] });
  });

  if (charts.length === 0) {
    container.innerHTML = '<div class="empty-state"><div class="empty-icon">📈</div><p>No chart data available for this dataset.</p></div>';
    return;
  }

  Object.values(_chartInstances).forEach(c => { try { c.destroy(); } catch {} });
  _chartInstances = {};

  container.innerHTML = `
    <div class="chart-toolbar">
      <select id="chart-type-filter" onchange="filterCharts(this.value)">
        <option value="">All Charts</option>
        <option value="histogram">Histograms</option>
        <option value="boxplot">Box Summaries</option>
      </select>
      <button class="btn-export" onclick="ExportManager.exportChartsImage()">⬇ Export Charts</button>
    </div>
    <div class="charts-grid" id="charts-grid">
      ${charts.map((ch, i) => `
        <div class="chart-box" data-type="${ch.title.includes('Histogram') ? 'histogram' : 'boxplot'}">
          <h3 class="chart-title">${escapeHtml(ch.title)}</h3>
          <canvas id="chart-canvas-${i}" class="chart-canvas"></canvas>
        </div>`).join('')}
    </div>
  `;

  requestAnimationFrame(() => {
    charts.forEach((ch, i) => {
      const canvas = document.getElementById('chart-canvas-' + i);
      if (!canvas || !window.Chart) return;
      try {
        _chartInstances[i] = new Chart(canvas.getContext('2d'), buildChartConfig(ch));
      } catch (err) { console.warn('Chart render error:', err); }
    });
  });
}

function buildChartConfig(ch) {
  const isDark    = document.documentElement.getAttribute('data-theme') !== 'light';
  const textColor = isDark ? '#cbd5e1' : '#374151';
  const gridColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
  return {
    type: 'bar',
    data: {
      labels: ch.labels || [],
      datasets: [{
        label: ch.title || '',
        data: ch.data || [],
        backgroundColor: generateColors(ch.data?.length || 10, 0.7),
        borderColor:     generateColors(ch.data?.length || 10, 1),
        borderWidth: 1
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: true,
      plugins: { legend: { labels: { color: textColor } } },
      scales: {
        x: { ticks: { color: textColor }, grid: { color: gridColor } },
        y: { ticks: { color: textColor }, grid: { color: gridColor } }
      }
    }
  };
}

function filterCharts(type) {
  document.querySelectorAll('.chart-box').forEach(box => {
    box.style.display = (!type || box.dataset.type === type) ? '' : 'none';
  });
}

function generateColors(count, alpha) {
  const palette = [
    `rgba(59,130,246,${alpha})`,  `rgba(16,185,129,${alpha})`,
    `rgba(245,158,11,${alpha})`,  `rgba(239,68,68,${alpha})`,
    `rgba(139,92,246,${alpha})`,  `rgba(236,72,153,${alpha})`,
    `rgba(6,182,212,${alpha})`,   `rgba(132,204,22,${alpha})`
  ];
  return Array(count).fill(0).map((_, i) => palette[i % palette.length]);
}

// ─── Correlation ──────────────────────────────────────────────────────────────

function renderCorrelation(data) {
  const container = document.getElementById('correlation-content');
  if (!container) return;
  const noData = requireData('correlation');
  if (noData) { container.innerHTML = noData; return; }

  const d    = data || globalData;
  const corr = d.advanced_visualization?.correlation || d.correlation || {};
  const cols = Object.keys(corr);

  if (cols.length === 0) {
    container.innerHTML = '<div class="empty-state"><p>No correlation data available (need ≥ 2 numeric columns).</p></div>';
    return;
  }

  const cellHtml = cols.map(row => `
    <tr>
      <td class="corr-header">${escapeHtml(row)}</td>
      ${cols.map(col => {
        const val = corr[row]?.[col];
        if (val == null) return `<td class="corr-cell" title="${row} × ${col}: —">—</td>`;
        const abs = Math.abs(val);
        const bg  = val > 0
          ? `rgba(16,185,129,${abs * 0.8})`
          : `rgba(239,68,68,${abs * 0.8})`;
        return `<td class="corr-cell" style="background:${bg}"
                    title="${row} × ${col}: ${val.toFixed(3)}">${val.toFixed(2)}</td>`;
      }).join('')}
    </tr>`).join('');

  container.innerHTML = `
    <div class="section-toolbar">
      <button class="btn-export" onclick="ExportManager.exportTableCSV('corr-table','correlation')">⬇ Export CSV</button>
    </div>
    <div class="corr-wrap">
      <table id="corr-table" class="corr-table">
        <thead>
          <tr><th></th>${cols.map(c => `<th class="corr-header">${escapeHtml(c)}</th>`).join('')}</tr>
        </thead>
        <tbody>${cellHtml}</tbody>
      </table>
    </div>
    <div class="corr-legend">
      <span class="legend-neg">■ Negative</span>
      <span class="legend-zero">■ Near Zero</span>
      <span class="legend-pos">■ Positive</span>
    </div>
  `;
}

// ─── Insights ─────────────────────────────────────────────────────────────────

function renderInsights(data) {
  const container = document.getElementById('insights-content');
  if (!container) return;
  const noData = requireData('insights');
  if (noData) { container.innerHTML = noData; return; }

  const d        = data || globalData;
  const insights = d.insights || [];

  if (insights.length === 0) {
    container.innerHTML = '<div class="empty-state"><p>No insights generated.</p></div>';
    return;
  }

  container.innerHTML = `
    <div class="insights-list">
      ${insights.map((ins, i) => {
        const text = typeof ins === 'string' ? ins : (ins.message || ins.text || String(ins));
        const type = typeof ins === 'object' ? (ins.type || 'info') : 'info';
        const icons = { info: 'ℹ️', warning: '⚠️', success: '✅', error: '❌' };
        return `
          <div class="insight-card insight-${type}" style="animation-delay:${i * 0.04}s">
            <span class="insight-icon">${icons[type] || 'ℹ️'}</span>
            <div class="insight-body">
              <p class="insight-message">${escapeHtml(text)}</p>
              ${typeof ins === 'object' && ins.column ? `<span class="insight-col">Column: ${escapeHtml(ins.column)}</span>` : ''}
            </div>
          </div>`;
      }).join('')}
    </div>
  `;
}

// ─── Missing Values Panel ─────────────────────────────────────────────────────

function renderMissingPanel(data) {
  const container = document.getElementById('missing-panel');
  if (!container) return;
  const noData = requireData('missing');
  if (noData) { container.innerHTML = noData; return; }

  const d      = data || globalData;
  const ma     = d.missing_analysis || {};
  const before = ma.before          || [];

  if (before.length === 0) {
    container.innerHTML = '<div class="empty-state"><p>✅ No missing values detected!</p></div>';
    return;
  }

  container.innerHTML = `
    <h3>Missing Values — Before Cleaning</h3>
    <div class="missing-list">
      ${before.map(col => `
        <div class="missing-row">
          <span class="missing-col">${escapeHtml(col.col)}</span>
          <span class="missing-type">(${col.col_type})</span>
          <div class="pct-bar-wrap">
            <div class="pct-bar" style="width:${Math.min(col.missing_pct, 100)}%"></div>
            <span>${col.missing_count.toLocaleString()} (${col.missing_pct}%)</span>
          </div>
        </div>`).join('')}
    </div>
    <div class="missing-strategy-note">
      <p>ℹ️ Missing values were automatically handled by the EDA pipeline.
         See the <strong>Data Quality</strong> section for the applied strategy per column.</p>
    </div>
  `;
}

// ─── Pivot Table ──────────────────────────────────────────────────────────────

function renderPivot(data) {
  const container = document.getElementById('pivot-content');
  if (!container) return;
  const noData = requireData('pivot');
  if (noData) { container.innerHTML = noData; return; }

  const d     = data || globalData;
  const pivot = d.pivot || d.pivot_table;

  if (!pivot) {
    container.innerHTML = '<div class="empty-state"><p>No pivot table data available.</p></div>';
    return;
  }

  const rows = Array.isArray(pivot) ? pivot : Object.entries(pivot).map(([k, v]) => ({ label: k, ...v }));
  if (!rows.length) { container.innerHTML = '<div class="empty-state"><p>Pivot table is empty.</p></div>'; return; }

  const headers = Object.keys(rows[0]);
  container.innerHTML = `
    <div class="section-toolbar">
      <input type="text" class="search-input" placeholder="Search pivot…" oninput="filterTable('pivot-table', this.value)">
      <button class="btn-export" onclick="ExportManager.exportTableCSV('pivot-table','pivot')">⬇ Export CSV</button>
    </div>
    <div class="table-wrap">
      <table id="pivot-table" class="data-table">
        <thead><tr>${headers.map(h => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead>
        <tbody>
          ${rows.map(row =>
            `<tr>${headers.map(h => `<td>${escapeHtml(String(row[h] ?? ''))}</td>`).join('')}</tr>`
          ).join('')}
        </tbody>
      </table>
    </div>
  `;
}

// ─── Value Counts ─────────────────────────────────────────────────────────────

function renderValueCounts(data) {
  const container = document.getElementById('value-counts-content');
  if (!container) return;
  const noData = requireData('value-counts');
  if (noData) { container.innerHTML = noData; return; }

  const d    = data || globalData;
  const vc   = d.value_counts || {};
  const cols = Object.keys(vc);

  if (!cols.length) {
    container.innerHTML = '<div class="empty-state"><p>No value count data available.</p></div>';
    return;
  }

  container.innerHTML = `
    <div class="section-toolbar">
      <select id="vc-col-select" class="select-input" onchange="renderVCForColumn(this.value)">
        ${cols.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
      </select>
      <input type="text" id="vc-search" class="search-input" placeholder="Filter values…"
             oninput="filterTable('vc-table', this.value)">
      <button class="btn-export" onclick="ExportManager.exportTableCSV('vc-table','value_counts')">⬇ Export CSV</button>
    </div>
    <div class="table-wrap" id="vc-table-wrap"></div>
  `;
  renderVCForColumn(cols[0]);
}

function renderVCForColumn(col) {
  const d = globalData;
  if (!d) return;
  const vc      = d.value_counts?.[col] || {};
  const entries = Object.entries(vc).sort((a, b) => b[1] - a[1]);
  const total   = entries.reduce((s, [, v]) => s + v, 0);

  const wrap = document.getElementById('vc-table-wrap');
  if (!wrap) return;
  wrap.innerHTML = `
    <table id="vc-table" class="data-table">
      <thead><tr><th>Value</th><th>Count</th><th>%</th></tr></thead>
      <tbody>
        ${entries.map(([val, count]) => {
          const pct = total ? ((count / total) * 100).toFixed(1) : '0';
          return `<tr>
            <td>${escapeHtml(String(val))}</td>
            <td>${count.toLocaleString()}</td>
            <td>
              <div class="pct-bar-wrap">
                <div class="pct-bar" style="width:${pct}%"></div>
                <span>${pct}%</span>
              </div>
            </td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
  `;
}

// ─── Predictive Modeling ──────────────────────────────────────────────────────

function populatePredictModel(data) {
  const d = data || globalData;
  if (!d) return;
  const ov   = d.overview || {};
  const cols = [...(ov.numeric_columns || []), ...(ov.categorical_columns || [])];

  const targetSelect  = document.getElementById('predict-target-select');
  const featureSelect = document.getElementById('predict-features-select');

  if (targetSelect) {
    targetSelect.innerHTML = '<option value="">Select target column…</option>' +
      cols.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  }
  if (featureSelect) {
    featureSelect.innerHTML = cols.map(c =>
      `<option value="${escapeHtml(c)}" selected>${escapeHtml(c)}</option>`
    ).join('');
  }
}

// ─── NLP Analytics ────────────────────────────────────────────────────────────

function renderNLP(data) {
  const container = document.getElementById('nlp-content');
  if (!container) return;
  const noData = requireData('nlp');
  if (noData) { container.innerHTML = noData; return; }

  const d   = data || globalData;
  const nlp = d.nlp || d.text_analysis;

  if (!nlp) {
    container.innerHTML = '<div class="empty-state"><p>No text columns detected for NLP analysis.</p></div>';
    return;
  }

  container.innerHTML = `
    <div class="nlp-grid">
      ${Object.entries(nlp).map(([col, analysis]) => `
        <div class="nlp-card">
          <h3>${escapeHtml(col)}</h3>
          <div class="nlp-stats">
            ${analysis.word_count ? `<div class="nlp-stat"><span>Avg words</span><strong>${analysis.word_count}</strong></div>` : ''}
            ${analysis.sentiment  ? `<div class="nlp-stat"><span>Sentiment</span><strong>${analysis.sentiment}</strong></div>` : ''}
            ${analysis.top_words  ? `<div class="nlp-stat"><span>Top words</span><strong>${analysis.top_words.slice(0,5).join(', ')}</strong></div>` : ''}
          </div>
        </div>`).join('')}
    </div>
  `;
}

// ─── EDA Accuracy (full section) ──────────────────────────────────────────────

function renderEDAAccuracy(data) {
  const container = document.getElementById('eda-accuracy-content');
  if (!container) return;
  const noData = requireData('eda-accuracy');
  if (noData) { container.innerHTML = noData; return; }

  const d   = data || globalData;
  const acc = d.eda_accuracy || {};
  const dq  = d.data_quality || {};
  const ov  = d.overview     || {};

  const edaAcc      = acc.eda_accuracy;
  const grade       = acc.grade        || '—';
  const mlReady     = acc.ml_ready;
  const issues      = acc.issues       || [];
  const suggestions = acc.suggestions  || [];

  const fileName = d._performance_metrics?.file_name || 'dataset';
  const rows     = ov.rows    || '—';
  const cols     = ov.columns || '—';
  const accColor = _qColor(edaAcc);

  function blockBar(pct, total = 20, color) {
    if (pct == null) return '<span style="color:var(--text-muted);">—</span>';
    const c      = color || _qColor(pct);
    const filled = Math.round((pct / 100) * total);
    const empty  = total - filled;
    return `<span style="font-family:monospace; font-size:0.85rem; letter-spacing:1px; color:${c};">${'█'.repeat(filled)}<span style="opacity:0.25;">${'░'.repeat(empty)}</span></span>`;
  }

  const dims = [
    { key: 'completeness', label: 'Completeness', weight: 0.25, icon: '📋', desc: 'How many cells have values — measures missing data coverage' },
    { key: 'validity',     label: 'Validity',     weight: 0.20, icon: '✅', desc: 'Data type correctness, range checks, format validation' },
    { key: 'consistency',  label: 'Consistency',  weight: 0.20, icon: '🔗', desc: 'Cross-field rules, categorical standardisation, constant cols' },
    { key: 'uniqueness',   label: 'Uniqueness',   weight: 0.20, icon: '🔑', desc: 'Duplicate row detection — unique records percentage' },
    { key: 'integrity',    label: 'Integrity',    weight: 0.15, icon: '🛡', desc: 'Schema health, mixed-type columns, severely null columns' },
  ];

  const dimCards = dims.map(dim => {
    const val   = acc[dim.key];
    const pct   = val != null ? val : 0;
    const color = _qColor(val);
    const wPct  = Math.round(dim.weight * 100);
    return `
      <div style="background:var(--surface-1,rgba(255,255,255,0.03)); border:1px solid var(--border,rgba(255,255,255,0.07)); border-radius:10px; padding:1rem;">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:0.6rem;">
          <div style="display:flex; align-items:center; gap:0.5rem;">
            <span style="font-size:1rem;">${dim.icon}</span>
            <span style="font-size:0.83rem; font-weight:600; color:var(--text-secondary);">${dim.label}</span>
            <span style="font-size:0.68rem; color:var(--text-muted); background:var(--surface-2,rgba(255,255,255,0.06)); padding:1px 5px; border-radius:3px;">weight ${wPct}%</span>
          </div>
          <span style="font-size:1.15rem; font-weight:800; color:${color};">${val != null ? val + '%' : '—'}</span>
        </div>
        <div style="margin-bottom:0.5rem;">
          ${blockBar(pct, 20, color)}
          <span style="font-size:0.75rem; color:${color}; margin-left:0.4rem; font-weight:600;">${pct}%</span>
        </div>
        <div style="height:4px; border-radius:2px; background:var(--surface-2,rgba(255,255,255,0.08)); overflow:hidden;">
          <div style="height:100%; width:${pct}%; background:${color}; border-radius:2px; transition:width 0.7s ease;"></div>
        </div>
        <p style="font-size:0.72rem; color:var(--text-muted); margin:0.5rem 0 0;">${dim.desc}</p>
      </div>`;
  }).join('');

  const issueRows = issues.length
    ? issues.map(i => `<div style="display:flex; gap:0.5rem; padding:0.45rem 0; border-bottom:1px solid var(--border,rgba(255,255,255,0.05));">
        <span style="color:#f59e0b; font-size:0.8rem; flex-shrink:0;">⚠</span>
        <span style="font-size:0.8rem; color:var(--text-secondary);">${escapeHtml(i)}</span>
      </div>`).join('')
    : `<div style="font-size:0.8rem; color:#10b981; padding:0.4rem 0;">✓ No issues detected — dataset is clean</div>`;

  const suggRows = suggestions.length
    ? suggestions.map((s, idx) => `
      <div style="display:flex; gap:0.75rem; padding:0.5rem 0.75rem; background:var(--surface-1,rgba(255,255,255,0.03));
                  border-left:3px solid #3b82f6; border-radius:0 6px 6px 0; margin-bottom:0.4rem;">
        <span style="font-size:0.75rem; font-weight:700; color:#3b82f6; min-width:18px;">${idx + 1}.</span>
        <span style="font-size:0.8rem; color:var(--text-secondary);">${escapeHtml(s)}</span>
      </div>`).join('')
    : `<div style="font-size:0.8rem; color:#10b981;">✓ No further action needed</div>`;

  container.innerHTML = `
    <div style="background:var(--surface-1,rgba(255,255,255,0.03)); border:1px solid var(--border,rgba(255,255,255,0.07)); border-radius:14px; padding:1.5rem; margin-bottom:1.25rem;">
      <div style="display:flex; align-items:flex-start; justify-content:space-between; flex-wrap:wrap; gap:1rem; margin-bottom:1rem;">
        <div>
          <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted); letter-spacing:0.07em; margin-bottom:0.35rem;">EDA ACCURACY</div>
          <div style="display:flex; align-items:baseline; gap:0.75rem;">
            <span style="font-size:3.5rem; font-weight:800; color:${accColor}; line-height:1;">${edaAcc != null ? edaAcc + '%' : '—'}</span>
            <div>
              <span style="font-size:0.85rem; font-weight:700; padding:4px 10px; border-radius:6px; background:${accColor}22; color:${accColor};">Grade ${grade}</span>
              <div style="font-size:0.72rem; margin-top:5px; color:${mlReady ? '#10b981' : '#ef4444'}; font-weight:600;">
                ${mlReady ? '✓ ML / DL / AI Ready' : '✗ Clean data before modelling'}
              </div>
            </div>
          </div>
        </div>
        <div style="font-size:0.78rem; color:var(--text-muted); text-align:right; line-height:1.7;">
          <div><strong style="color:var(--text-secondary);">${escapeHtml(fileName)}</strong></div>
          <div>${typeof rows === 'number' ? rows.toLocaleString() : rows} rows × ${cols} columns</div>
          <div>Missing: ${acc.missing_pct ?? '—'}%&nbsp;·&nbsp;Duplicates: ${acc.duplicate_pct ?? '—'}%</div>
        </div>
      </div>
      <div style="margin-bottom:0.4rem;">${blockBar(edaAcc, 30, accColor)}</div>
      <div style="height:10px; border-radius:5px; background:var(--surface-2,rgba(255,255,255,0.08)); overflow:hidden;">
        <div style="height:100%; width:${edaAcc ?? 0}%; background:${accColor}; border-radius:5px; transition:width 1s ease;"></div>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:0.67rem; color:var(--text-muted); margin-top:3px;">
        <span>0% — Unusable</span><span>50% — Needs work</span><span>75% — ML threshold</span><span>100% — Perfect</span>
      </div>
    </div>
    <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted); letter-spacing:0.06em; margin-bottom:0.75rem;">5 QUALITY DIMENSIONS</div>
    <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(190px,1fr)); gap:0.85rem; margin-bottom:1.25rem;">${dimCards}</div>
    <div style="display:grid; grid-template-columns:1fr 1fr; gap:1.25rem; margin-bottom:1.5rem;">
      <div style="background:var(--surface-1,rgba(255,255,255,0.03)); border:1px solid var(--border,rgba(255,255,255,0.07)); border-radius:12px; padding:1.25rem;">
        <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted); letter-spacing:0.06em; margin-bottom:0.65rem;">ISSUES DETECTED</div>
        ${issueRows}
      </div>
      <div style="background:var(--surface-1,rgba(255,255,255,0.03)); border:1px solid var(--border,rgba(255,255,255,0.07)); border-radius:12px; padding:1.25rem;">
        <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted); letter-spacing:0.06em; margin-bottom:0.65rem;">RECOMMENDATIONS</div>
        ${suggRows}
      </div>
    </div>
    <div id="acc-code-workspace" style="background:var(--surface-1,rgba(255,255,255,0.03)); border:1px solid var(--border,rgba(255,255,255,0.07)); border-radius:14px; overflow:hidden;">
      <div style="display:flex; align-items:center; justify-content:space-between; padding:0.85rem 1.25rem; border-bottom:1px solid var(--border,rgba(255,255,255,0.07));">
        <div style="display:flex; align-items:center; gap:0.6rem;">
          <span style="font-size:0.9rem;">💻</span>
          <span style="font-size:0.82rem; font-weight:600; color:var(--text-secondary);">Coding Workspace</span>
          <span style="font-size:0.7rem; color:var(--text-muted); background:var(--surface-2,rgba(255,255,255,0.06)); padding:1px 7px; border-radius:10px;">Python</span>
        </div>
        <div style="display:flex; gap:0.5rem;">
          <button onclick="accCodeClear()" style="font-size:0.75rem; padding:4px 10px; border-radius:5px; background:transparent; border:1px solid var(--border,rgba(255,255,255,0.12)); color:var(--text-muted); cursor:pointer;">Clear</button>
          <button onclick="accCodeRun()"   style="font-size:0.75rem; padding:4px 14px; border-radius:5px; background:#3b82f6; border:none; color:#fff; cursor:pointer; font-weight:600;">▶ Run</button>
        </div>
      </div>
      <textarea id="acc-code-editor" spellcheck="false"
        placeholder="# Write Python code here. pandas (pd) and numpy (np) are available.&#10;# The EDA result is available as: dataset&#10;# Example:&#10;import json&#10;acc = dataset.get('eda_accuracy', {})&#10;print('EDA Accuracy:', acc.get('eda_accuracy'), '%')"
        style="width:100%; min-height:160px; padding:1rem 1.25rem; background:var(--surface-2,rgba(0,0,0,0.2)); color:var(--text-secondary); border:none; outline:none; resize:vertical; font-family:monospace; font-size:0.82rem; line-height:1.6; box-sizing:border-box; tab-size:4;"></textarea>
      <div id="acc-code-output" style="min-height:60px; padding:0.85rem 1.25rem; border-top:1px solid var(--border,rgba(255,255,255,0.07)); background:var(--surface-2,rgba(0,0,0,0.15));">
        <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted); letter-spacing:0.05em; margin-bottom:0.4rem;">OUTPUT</div>
        <pre id="acc-code-output-text" style="font-family:monospace; font-size:0.8rem; line-height:1.6; color:var(--text-secondary); margin:0; white-space:pre-wrap; word-break:break-word;">Ready — press ▶ Run to execute.</pre>
      </div>
    </div>
  `;

  const editor = document.getElementById('acc-code-editor');
  if (editor) {
    editor.addEventListener('keydown', e => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = editor.selectionStart;
        editor.value = editor.value.substring(0, s) + '    ' + editor.value.substring(editor.selectionEnd);
        editor.selectionStart = editor.selectionEnd = s + 4;
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); accCodeRun(); }
    });
  }
}

// ─── Coding workspace helpers ──────────────────────────────────────────────────

async function accCodeRun() {
  const editor = document.getElementById('acc-code-editor');
  const outEl  = document.getElementById('acc-code-output-text');
  if (!editor || !outEl) return;
  const code = editor.value.trim();
  if (!code) { outEl.textContent = 'No code to run.'; outEl.style.color = 'var(--text-muted)'; return; }
  outEl.textContent = '⟳ Running…';
  outEl.style.color = 'var(--text-muted)';
  try {
    const res  = await fetch('/code-run', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (localStorage.getItem('kore_token') || '') },
      body: JSON.stringify({ code, dataset: window._globalDataForCode || null }),
    });
    const data = await res.json();
    if (data.error) {
      outEl.style.color = '#ef4444';
      outEl.textContent = (data.output ? data.output + '\n' : '') + '─── Error ───\n' + data.error;
    } else {
      outEl.style.color = '#10b981';
      outEl.textContent = data.output || '(no output)';
      if (data.result) outEl.textContent += '\n─── result ───\n' + JSON.stringify(data.result, null, 2);
    }
  } catch (err) {
    outEl.style.color = '#ef4444';
    outEl.textContent = 'Network error: ' + err.message;
  }
}

function accCodeClear() {
  const editor = document.getElementById('acc-code-editor');
  const outEl  = document.getElementById('acc-code-output-text');
  if (editor) editor.value = '';
  if (outEl)  { outEl.textContent = 'Ready — press ▶ Run to execute.'; outEl.style.color = 'var(--text-muted)'; }
}

window.accCodeRun   = accCodeRun;
window.accCodeClear = accCodeClear;

// ─── Missing value strategy (UI action) ───────────────────────────────────────
function applyMissingStrategy() {
  const strategy = document.getElementById('missing-strategy')?.value;
  NotificationManager.add(`Missing value strategy "${strategy}" noted`, 'info');
}

// ─── Search / Filter ──────────────────────────────────────────────────────────
function filterTable(tableId, query) {
  const table = document.getElementById(tableId);
  if (!table) return;
  const q = query.toLowerCase().trim();
  table.querySelectorAll('tbody tr').forEach(row => {
    row.style.display = (!q || row.textContent.toLowerCase().includes(q)) ? '' : 'none';
  });
}

// ─── Export Manager ───────────────────────────────────────────────────────────

const ExportManager = (() => {

  function exportTableCSV(tableId, filename) {
    const table = document.getElementById(tableId);
    if (!table) return;
    const rows = [...table.querySelectorAll('tr')];
    const csv  = rows
      .filter(r => r.style.display !== 'none')
      .map(r => [...r.querySelectorAll('th,td')]
        .map(c => `"${c.textContent.replace(/"/g,'""').trim()}"`)
        .join(','))
      .join('\n');
    downloadBlob(csv, `${filename}_${dateStamp()}.csv`, 'text/csv');
    NotificationManager.add(`Exported "${filename}.csv"`, 'success');
  }

  function exportTableExcel(tableId, filename) {
    if (window.XLSX) {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.table_to_sheet(document.getElementById(tableId));
      XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
      XLSX.writeFile(wb, `${filename}_${dateStamp()}.xlsx`);
      NotificationManager.add(`Exported "${filename}.xlsx"`, 'success');
    } else {
      exportTableCSV(tableId, filename);
    }
  }

  function exportJSON(data, filename) {
    const json = JSON.stringify(data, null, 2);
    downloadBlob(json, `${filename}_${dateStamp()}.json`, 'application/json');
    NotificationManager.add(`Exported "${filename}.json"`, 'success');
  }

  function exportChartsImage() {
    document.querySelectorAll('.chart-canvas').forEach((canvas, i) => {
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = `chart_${i+1}_${dateStamp()}.png`;
      a.click();
    });
    NotificationManager.add('Charts exported as PNG images', 'success');
  }

  function exportFullReport() {
    if (!globalData) { alert('No data loaded.'); return; }
    const name = localStorage.getItem('kore_name') || 'User';
    const ts   = new Date().toLocaleString();
    const ov   = globalData.overview || {};
    const ins  = (globalData.insights || []).map(i => typeof i === 'string' ? i : (i.message || '')).filter(Boolean);
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Kore EDA Report</title>
<style>body{font-family:sans-serif;max-width:900px;margin:2rem auto;color:#333}
h1{color:#1e40af}table{border-collapse:collapse;width:100%}
td,th{border:1px solid #ddd;padding:8px;text-align:left}th{background:#f3f4f6}</style></head>
<body>
<h1>EDA Report — Kore_data-ex</h1>
<p>Generated by <strong>${escapeHtml(name)}</strong> on ${ts}</p>
<h2>Overview</h2>
<p>Rows: ${ov.rows || '—'} · Columns: ${ov.columns || '—'}</p>
<h2>Insights</h2>
<ul>${ins.map(i => `<li>${escapeHtml(i)}</li>`).join('')}</ul>
</body></html>`;
    downloadBlob(html, `eda_report_${dateStamp()}.html`, 'text/html');
    NotificationManager.add('Full EDA report exported', 'success');
  }

  function downloadBlob(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function dateStamp() { return new Date().toISOString().slice(0, 10); }

  return { exportTableCSV, exportTableExcel, exportJSON, exportChartsImage, exportFullReport };
})();

// ─── EDA Simulation ───────────────────────────────────────────────────────────

const phases = [
  { label: 'Loading dataset',          duration: 800  },
  { label: 'Inspecting structure',     duration: 600  },
  { label: 'Computing statistics',     duration: 900  },
  { label: 'Detecting missing values', duration: 700  },
  { label: 'Building correlations',    duration: 1000 },
  { label: 'Generating charts',        duration: 800  },
  { label: 'Running NLP analysis',     duration: 700  },
  { label: 'Deriving insights',        duration: 600  },
  { label: 'Finalising report',        duration: 400  }
];

async function streamPhases(containerEl, onComplete) {
  containerEl.innerHTML = '';
  for (const phase of phases) {
    const item = document.createElement('div');
    item.className = 'sim-phase pending';
    item.innerHTML = `<span class="sim-dot"></span><span>${phase.label}…</span>`;
    containerEl.appendChild(item);
    containerEl.scrollTop = containerEl.scrollHeight;
    await new Promise(r => setTimeout(r, phase.duration));
    item.className = 'sim-phase done';
    item.querySelector('.sim-dot').textContent = '✓';
  }
  if (onComplete) onComplete();
}

async function runDemoSimulation() {
  const btn       = document.getElementById('demo-sim-btn');
  const panel     = document.getElementById('sim-panel');
  const phaseList = document.getElementById('sim-phase-list');
  if (!phaseList) return;
  if (btn) btn.disabled = true;
  if (panel) panel.classList.add('open');
  NotificationManager.add('EDA Simulation started', 'info');
  await streamPhases(phaseList, () => {
    NotificationManager.add('EDA Simulation complete!', 'success');
    if (btn) btn.disabled = false;
  });
}

// ─── Init ─────────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  const uploadInput = document.getElementById('file-upload-input');
  const uploadDrop  = document.getElementById('upload-drop-zone');

  if (uploadInput) uploadInput.addEventListener('change', e => uploadFile(e.target.files[0]));
  if (uploadDrop) {
    uploadDrop.addEventListener('dragover',  e => { e.preventDefault(); uploadDrop.classList.add('drag-over'); });
    uploadDrop.addEventListener('dragleave', ()  => uploadDrop.classList.remove('drag-over'));
    uploadDrop.addEventListener('drop', e => {
      e.preventDefault();
      uploadDrop.classList.remove('drag-over');
      uploadFile(e.dataTransfer.files[0]);
    });
  }

  document.querySelectorAll('[data-section]').forEach(el => {
    el.addEventListener('click', () => {
      const section = el.dataset.section;
      showSection(section);
      switch (section) {
        case 'overview':       renderOverview();        break;
        case 'quality':        renderQuality();         break;
        case 'structure':      renderStructure();       break;
        case 'view-data':      initViewDataset();       break;
        case 'charts':         renderCharts();          break;
        case 'correlation':    renderCorrelation();     break;
        case 'insights':       renderInsights();        break;
        case 'pivot':          renderPivot();           break;
        case 'value-counts':   renderValueCounts();     break;
        case 'eda-accuracy':   renderEDAAccuracy();     break;
        case 'predict':        populatePredictModel();  break;
        case 'nlp':            renderNLP();             break;
        case 'missing':        renderMissingPanel();    break;
        case 'workspaces':     WorkspaceManager.renderWorkspaces();   break;
        case 'recycle-bin':    WorkspaceManager.renderRecycleBin();   break;
        case 'shared-files':   ShareManager.renderSentFiles();        break;
        case 'received-files': ShareManager.renderReceivedFiles();    break;
      }
    });
  });

  const fabBtn    = document.getElementById('demo-sim-btn');
  if (fabBtn)    fabBtn.addEventListener('click', runDemoSimulation);

  const reportBtn = document.getElementById('export-report-btn');
  if (reportBtn) reportBtn.addEventListener('click', ExportManager.exportFullReport);
});

// ─── Global Exports ───────────────────────────────────────────────────────────

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function timeAgo(isoString) {
  const diff = Date.now() - new Date(isoString).getTime();
  const sec  = Math.floor(diff / 1000);
  if (sec < 60)    return 'just now';
  if (sec < 3600)  return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
}

// Expose overview helpers globally so inline onclick handlers in injected HTML work
window.escapeHtml            = escapeHtml;
window.timeAgo               = timeAgo;
window.ExportManager         = ExportManager;
window.filterTable           = filterTable;
window.showSection           = showSection;
window.renderVCForColumn     = renderVCForColumn;
window.applyMissingStrategy  = applyMissingStrategy;
window.runDemoSimulation     = runDemoSimulation;
window.renderEDAAccuracy     = renderEDAAccuracy;
window.renderQuality         = renderQuality;
window.renderStructure       = renderStructure;
window.renderMissingPanel    = renderMissingPanel;
window.renderValueCounts     = renderValueCounts;

// Overview drill helpers must be global (used in onclick= in injected HTML)
window._ovDrill              = _ovDrill;
window._ovCloseDrill         = _ovCloseDrill;
window._ovSetMode            = _ovSetMode;
window._ovSetPct             = _ovSetPct;
window._ovRenderTable        = _ovRenderTable;
window._ovSortBy             = _ovSortBy;
window._ovOpenEditPanel      = _ovOpenEditPanel;
window._ovCloseEditPanel     = _ovCloseEditPanel;
window._ovShowEditNotice     = _ovShowEditNotice;
window.skeletonHtml          = skeletonHtml;
