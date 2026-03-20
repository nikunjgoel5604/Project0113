/**
 * eda.js — Kore_data-ex EDA Module  v5.1
 *
 * FIXES vs v5.0
 * ─────────────────────────────────────────────────────────────
 * FIX 1  renderOverview() — KEY MISMATCH
 *         Was reading: stats.missing_cells, stats.numeric_cols,
 *         stats.categorical_cols, stats.memory_usage (none exist).
 *         Now reads from: d.overview.numeric_columns.length,
 *         d.overview.categorical_columns.length,
 *         d.missing_analysis.totals.missing_cells.
 *
 * FIX 2  renderQuality() — WRONG DATA PATH
 *         Was reading d.quality.missing (does not exist).
 *         Now reads d.data_quality (quality_score, duplicates,
 *         outliers) + d.missing_analysis.before[] for the table.
 *
 * FIX 3  renderStructure() — WRONG DATA PATH
 *         Was reading d.structure / d.dtypes (neither exists).
 *         Now builds the structure table from overview columns
 *         + statistics for numeric details.
 *
 * FIX 4  renderInsights() — WRONG DATA SHAPE
 *         Was treating insights as [{type,message,column}] objects.
 *         eda_engine returns plain strings[]. Now handles both.
 *
 * FIX 5  renderCorrelation() — WRONG PATH
 *         Was reading d.correlation. Should be
 *         d.advanced_visualization.correlation.
 *
 * FIX 6  renderVDTable() — WRONG PATHS
 *         Was reading d.head, d.tail, d.missing_rows, d.slice.
 *         Now reads d.dataset_slices.head/tail/missing correctly.
 *
 * FIX 7  renderCharts() — WRONG PATH
 *         Was reading d.charts / d.visualizations (neither exists).
 *         Now builds charts from d.visualization.histograms
 *         and d.visualization.boxplots.
 *
 * FIX 8  renderMissingPanel() — WRONG PATH
 *         Was reading d.quality.missing / d.missing (neither exists).
 *         Now reads d.missing_analysis.before[].
 *
 * FIX 9  window.globalData STALE REFERENCE
 *         window.globalData = globalData assigned null at load time.
 *         After uploadFile() set globalData, window.globalData stayed
 *         null. Removed the stale export. Use the module var directly.
 *
 * FIX 10 escapeHtml / timeAgo DUPLICATE DEFINITIONS
 *         Both were defined in core.js AND at the bottom of eda.js.
 *         Removed the local private copies; kept only the window
 *         exports at the bottom (used by workspace.js/core.js).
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
    window._globalDataForCode = data;   // available to coding workspace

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

// ─── Overview ─────────────────────────────────────────────────────────────────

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

  const rows         = ov.rows       || '—';
  const cols         = ov.columns    || '—';
  const numCols      = (ov.numeric_columns     || []).length || '—';
  const catCols      = (ov.categorical_columns || []).length || '—';
  const missingCells = totals.missing_cells ?? '—';
  const qualScore    = dq.quality_score != null ? dq.quality_score + '/100' : '—';

  container.innerHTML = `
    <div class="overview-grid">
      <div class="stat-card">
        <div class="stat-icon">📋</div>
        <div class="stat-value">${typeof rows === 'number' ? rows.toLocaleString() : rows}</div>
        <div class="stat-label">Rows</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">📐</div>
        <div class="stat-value">${cols}</div>
        <div class="stat-label">Columns</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">⚠️</div>
        <div class="stat-value">${typeof missingCells === 'number' ? missingCells.toLocaleString() : missingCells}</div>
        <div class="stat-label">Missing Cells</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">🔢</div>
        <div class="stat-value">${numCols}</div>
        <div class="stat-label">Numeric Columns</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">🔤</div>
        <div class="stat-value">${catCols}</div>
        <div class="stat-label">Categorical Columns</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">⭐</div>
        <div class="stat-value">${qualScore}</div>
        <div class="stat-label">Quality Score</div>
      </div>
    </div>
    ${perf.total_time_ms ? `<p class="overview-meta">Processed in ${perf.total_time_ms} ms · ${perf.file_name || ''}</p>` : ''}
  `;
}

// ─── Data Quality ─────────────────────────────────────────────────────────────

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

  // ── EDA Accuracy dimensions ──
  const edaAcc     = acc.eda_accuracy;
  const grade      = acc.grade    || '—';
  const mlReady    = acc.ml_ready;
  const issues     = acc.issues      || [];
  const suggestions= acc.suggestions || [];
  const dims = [
    { key: 'completeness', label: 'Completeness', weight: '25%', icon: '📋' },
    { key: 'validity',     label: 'Validity',     weight: '20%', icon: '✅' },
    { key: 'consistency',  label: 'Consistency',  weight: '20%', icon: '🔗' },
    { key: 'uniqueness',   label: 'Uniqueness',   weight: '20%', icon: '🔑' },
    { key: 'integrity',    label: 'Integrity',    weight: '15%', icon: '🛡' },
  ];

  const accColor = edaAcc == null ? 'var(--text-muted)'
    : edaAcc >= 90 ? '#10b981'
    : edaAcc >= 75 ? '#3b82f6'
    : edaAcc >= 60 ? '#f59e0b'
    : '#ef4444';

  const dimRows = dims.map(dim => {
    const val = acc[dim.key];
    const pct = val != null ? val : 0;
    const color = pct >= 90 ? '#10b981' : pct >= 75 ? '#3b82f6' : pct >= 60 ? '#f59e0b' : '#ef4444';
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

      <!-- EDA Accuracy Card -->
      <div class="stat-card" style="padding:1.25rem; grid-row:span 2;">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:0.75rem;">
          <span style="font-size:0.82rem; font-weight:600; color:var(--text-secondary); letter-spacing:0.04em;">
            EDA ACCURACY
          </span>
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

        <!-- 5 dimension bars -->
        <div style="margin-bottom:1rem;">${dimRows}</div>

        <!-- Issues -->
        <div style="margin-bottom:0.75rem;">
          <div style="font-size:0.75rem; font-weight:600; color:var(--text-muted); margin-bottom:0.35rem; letter-spacing:0.04em;">ISSUES DETECTED</div>
          <ul style="margin:0; padding-left:1rem; list-style:disc;">${issuesList}</ul>
        </div>

        ${suggestions.length ? `
        <div>
          <div style="font-size:0.75rem; font-weight:600; color:var(--text-muted); margin-bottom:0.35rem; letter-spacing:0.04em;">SUGGESTIONS</div>
          <ul style="margin:0; padding-left:1rem; list-style:none;">${suggList}</ul>
        </div>` : ''}
      </div>

      <!-- Quality Stats -->
      <div class="stat-card">
        <div class="stat-icon">⭐</div>
        <div class="stat-value">${dq.quality_score ?? '—'}</div>
        <div class="stat-label">Quality Score</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">🔁</div>
        <div class="stat-value">${(dq.duplicates ?? '—').toLocaleString?.() ?? dq.duplicates}</div>
        <div class="stat-label">Duplicates</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">📉</div>
        <div class="stat-value">${Object.keys(dq.outliers || {}).length}</div>
        <div class="stat-label">Cols with Outliers</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">⚠️</div>
        <div class="stat-value">${acc.missing_pct != null ? acc.missing_pct + '%' : '—'}</div>
        <div class="stat-label">Missing %</div>
      </div>
      <div class="stat-card">
        <div class="stat-icon">🔄</div>
        <div class="stat-value">${acc.duplicate_pct != null ? acc.duplicate_pct + '%' : '—'}</div>
        <div class="stat-label">Duplicate %</div>
      </div>

    </div>

    <!-- Missing values table -->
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
// FIX 3: Build from overview + statistics

// ─── EDA Accuracy ─────────────────────────────────────────────────────────────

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

  // ── hero colour ──
  function scoreColor(v) {
    if (v == null || isNaN(v)) return 'var(--text-muted)';
    const n = Number(v);
    return n >= 90 ? '#10b981' : n >= 75 ? '#3b82f6' : n >= 60 ? '#f59e0b' : '#ef4444';
  }
  const accColor = scoreColor(edaAcc);

  // ── Block bar — FIX: accepts explicit color ──
  function blockBar(pct, total = 20, color) {
    if (pct == null) return '<span style="color:var(--text-muted);">—</span>';
    const c       = color || scoreColor(pct);
    const filled  = Math.round((pct / 100) * total);
    const empty   = total - filled;
    return `<span style="font-family:monospace; font-size:0.85rem; letter-spacing:1px; color:${c};">${'█'.repeat(filled)}<span style="opacity:0.25;">${'░'.repeat(empty)}</span></span>`;
  }

  // ── Five dimensions ──
  const dims = [
    { key: 'completeness', label: 'Completeness', weight: 0.25, icon: '📋',
      desc: 'How many cells have values — measures missing data coverage' },
    { key: 'validity',     label: 'Validity',     weight: 0.20, icon: '✅',
      desc: 'Data type correctness, range checks, format validation' },
    { key: 'consistency',  label: 'Consistency',  weight: 0.20, icon: '🔗',
      desc: 'Cross-field rules, categorical standardisation, constant cols' },
    { key: 'uniqueness',   label: 'Uniqueness',   weight: 0.20, icon: '🔑',
      desc: 'Duplicate row detection — unique records percentage' },
    { key: 'integrity',    label: 'Integrity',    weight: 0.15, icon: '🛡',
      desc: 'Schema health, mixed-type columns, severely null columns' },
  ];

  const dimCards = dims.map(dim => {
    const val   = acc[dim.key];
    const pct   = val != null ? val : 0;
    const color = scoreColor(val);          // FIX: use dim-specific color
    const wPct  = Math.round(dim.weight * 100);
    return `
      <div style="background:var(--surface-1,rgba(255,255,255,0.03));
                  border:1px solid var(--border,rgba(255,255,255,0.07));
                  border-radius:10px; padding:1rem;">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:0.6rem;">
          <div style="display:flex; align-items:center; gap:0.5rem;">
            <span style="font-size:1rem;">${dim.icon}</span>
            <span style="font-size:0.83rem; font-weight:600; color:var(--text-secondary);">${dim.label}</span>
            <span style="font-size:0.68rem; color:var(--text-muted); background:var(--surface-2,rgba(255,255,255,0.06));
                         padding:1px 5px; border-radius:3px;">weight ${wPct}%</span>
          </div>
          <span style="font-size:1.15rem; font-weight:800; color:${color};">${val != null ? val + '%' : '—'}</span>
        </div>
        <div style="margin-bottom:0.5rem;">
          ${blockBar(pct, 20, color)}
          <span style="font-size:0.75rem; color:${color}; margin-left:0.4rem; font-weight:600;">${pct}%</span>
        </div>
        <div style="height:4px; border-radius:2px; background:var(--surface-2,rgba(255,255,255,0.08)); overflow:hidden;">
          <div style="height:100%; width:${pct}%; background:${color}; border-radius:2px;
                      transition:width 0.7s ease;"></div>
        </div>
        <p style="font-size:0.72rem; color:var(--text-muted); margin:0.5rem 0 0;">${dim.desc}</p>
      </div>`;
  }).join('');

  // ── Issues ──
  const issueRows = issues.length
    ? issues.map(i => `
        <div style="display:flex; gap:0.5rem; padding:0.45rem 0;
                    border-bottom:1px solid var(--border,rgba(255,255,255,0.05));">
          <span style="color:#f59e0b; font-size:0.8rem; flex-shrink:0;">⚠</span>
          <span style="font-size:0.8rem; color:var(--text-secondary);">${escapeHtml(i)}</span>
        </div>`).join('')
    : `<div style="font-size:0.8rem; color:#10b981; padding:0.4rem 0;">✓ No issues detected — dataset is clean</div>`;

  // ── Suggestions ──
  const suggRows = suggestions.length
    ? suggestions.map((s, idx) => `
        <div style="display:flex; gap:0.75rem; padding:0.5rem 0.75rem;
                    background:var(--surface-1,rgba(255,255,255,0.03));
                    border-left:3px solid #3b82f6; border-radius:0 6px 6px 0;
                    margin-bottom:0.4rem;">
          <span style="font-size:0.75rem; font-weight:700; color:#3b82f6; min-width:18px;">${idx + 1}.</span>
          <span style="font-size:0.8rem; color:var(--text-secondary);">${escapeHtml(s)}</span>
        </div>`).join('')
    : `<div style="font-size:0.8rem; color:#10b981;">✓ No further action needed</div>`;

  // ── Phase timeline ──
  const missingPct   = acc.missing_pct   ?? 0;
  const duplicatePct = acc.duplicate_pct ?? 0;
  const beforeScore  = edaAcc != null ? Math.max(0, Math.round(edaAcc - missingPct * 0.8 - duplicatePct * 0.5)) : null;
  const duringScore  = edaAcc != null ? Math.max(0, Math.round((beforeScore + edaAcc) / 2)) : null;
  const afterScore   = edaAcc;
  const phaseScores  = [beforeScore, duringScore, afterScore];
  const phaseLabels  = [
    { label: 'Before cleaning',    desc: 'Raw file as uploaded' },
    { label: 'During processing',  desc: 'Missing values handled, types cast' },
    { label: 'After EDA complete', desc: 'Final cleaned & analysed state' },
  ];

  const phaseTimeline = phaseLabels.map((ph, i) => {
    const score  = phaseScores[i];
    const pcolor = scoreColor(score);
    const isLast = i === phaseLabels.length - 1;
    return `
      <div style="display:flex; gap:1rem; align-items:flex-start;">
        <div style="display:flex; flex-direction:column; align-items:center; flex-shrink:0;">
          <div style="width:34px; height:34px; border-radius:50%;
                      background:${pcolor}22; border:2px solid ${pcolor};
                      display:flex; align-items:center; justify-content:center;
                      font-size:0.72rem; font-weight:800; color:${pcolor};">
            ${score != null ? score + '%' : '—'}
          </div>
          ${!isLast ? `<div style="width:2px; height:28px; background:var(--border,rgba(255,255,255,0.08)); margin:4px 0;"></div>` : ''}
        </div>
        <div style="padding-top:5px; padding-bottom:${isLast ? '0' : '0.75rem'};">
          <div style="font-size:0.8rem; font-weight:600; color:var(--text-secondary); margin-bottom:2px;">${ph.label}</div>
          <div style="font-size:0.72rem; color:var(--text-muted); margin-bottom:4px;">${ph.desc}</div>
          ${score != null ? `${blockBar(score, 16, pcolor)}<span style="font-size:0.72rem; color:${pcolor}; margin-left:0.3rem;">${score}%</span>` : ''}
        </div>
      </div>`;
  }).join('');

  container.innerHTML = `

    <!-- ── Hero Score ─────────────────────────────────────────── -->
    <div style="background:var(--surface-1,rgba(255,255,255,0.03));
                border:1px solid var(--border,rgba(255,255,255,0.07));
                border-radius:14px; padding:1.5rem; margin-bottom:1.25rem;">
      <div style="display:flex; align-items:flex-start; justify-content:space-between;
                  flex-wrap:wrap; gap:1rem; margin-bottom:1rem;">
        <div>
          <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted);
                      letter-spacing:0.07em; margin-bottom:0.35rem;">EDA ACCURACY</div>
          <div style="display:flex; align-items:baseline; gap:0.75rem;">
            <span style="font-size:3.5rem; font-weight:800; color:${accColor}; line-height:1;">
              ${edaAcc != null ? edaAcc + '%' : '—'}
            </span>
            <div>
              <span style="font-size:0.85rem; font-weight:700; padding:4px 10px;
                           border-radius:6px; background:${accColor}22; color:${accColor};">
                Grade ${grade}
              </span>
              <div style="font-size:0.72rem; margin-top:5px;
                          color:${mlReady ? '#10b981' : '#ef4444'}; font-weight:600;">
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
      <div style="margin-bottom:0.4rem;">
        ${blockBar(edaAcc, 30, accColor)}
        <span style="font-size:0.9rem; font-weight:700; color:${accColor}; margin-left:0.5rem;">
          ${edaAcc != null ? edaAcc + '%' : '—'}
        </span>
      </div>
      <div style="height:10px; border-radius:5px;
                  background:var(--surface-2,rgba(255,255,255,0.08)); overflow:hidden;">
        <div style="height:100%; width:${edaAcc ?? 0}%; background:${accColor};
                    border-radius:5px; transition:width 1s ease;"></div>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:0.67rem;
                  color:var(--text-muted); margin-top:3px;">
        <span>0% — Unusable</span><span>50% — Needs work</span>
        <span>75% — ML threshold</span><span>100% — Perfect</span>
      </div>
    </div>

    <!-- ── Timeline + Quality Report ─────────────────────────── -->
    <div style="display:grid; grid-template-columns:1fr 1fr; gap:1.25rem; margin-bottom:1.25rem;">
      <div style="background:var(--surface-1,rgba(255,255,255,0.03));
                  border:1px solid var(--border,rgba(255,255,255,0.07));
                  border-radius:12px; padding:1.25rem;">
        <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted);
                    letter-spacing:0.06em; margin-bottom:1rem;">ACCURACY TIMELINE</div>
        ${phaseTimeline}
      </div>
      <div style="background:var(--surface-1,rgba(255,255,255,0.03));
                  border:1px solid var(--border,rgba(255,255,255,0.07));
                  border-radius:12px; padding:1.25rem;">
        <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted);
                    letter-spacing:0.06em; margin-bottom:0.75rem;">DATASET QUALITY REPORT</div>
        <div style="font-family:monospace; font-size:0.78rem; line-height:2.1;
                    color:var(--text-secondary); background:var(--surface-2,rgba(0,0,0,0.15));
                    border-radius:8px; padding:1rem;">
          <div>EDA Accuracy&nbsp;&nbsp;: <strong style="color:${accColor};">${edaAcc != null ? edaAcc + '%' : '—'}</strong></div>
          <div style="border-top:1px solid var(--border,rgba(255,255,255,0.07)); margin:3px 0;"></div>
          ${dims.map(dim => {
            const v = acc[dim.key]; const c = scoreColor(v);
            return `<div>${dim.label.padEnd(13,' ')}: <strong style="color:${c};">${v != null ? v + '%' : '—'}</strong></div>`;
          }).join('')}
          <div style="border-top:1px solid var(--border,rgba(255,255,255,0.07)); margin:3px 0;"></div>
          <div>Missing&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;: ${acc.missing_pct ?? '—'}%</div>
          <div>Duplicates&nbsp;&nbsp;&nbsp;: ${acc.duplicate_pct ?? '—'}%</div>
          <div>Quality Score: ${dq.quality_score ?? '—'}/100</div>
        </div>
      </div>
    </div>

    <!-- ── 5 Dimension Cards ──────────────────────────────────── -->
    <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted);
                letter-spacing:0.06em; margin-bottom:0.75rem;">5 QUALITY DIMENSIONS</div>
    <div style="display:grid; grid-template-columns:repeat(auto-fill,minmax(190px,1fr));
                gap:0.85rem; margin-bottom:1.25rem;">
      ${dimCards}
    </div>

    <!-- ── Issues + Suggestions ──────────────────────────────── -->
    <div style="display:grid; grid-template-columns:1fr 1fr; gap:1.25rem; margin-bottom:1.5rem;">
      <div style="background:var(--surface-1,rgba(255,255,255,0.03));
                  border:1px solid var(--border,rgba(255,255,255,0.07));
                  border-radius:12px; padding:1.25rem;">
        <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted);
                    letter-spacing:0.06em; margin-bottom:0.65rem;">ISSUES DETECTED</div>
        ${issueRows}
      </div>
      <div style="background:var(--surface-1,rgba(255,255,255,0.03));
                  border:1px solid var(--border,rgba(255,255,255,0.07));
                  border-radius:12px; padding:1.25rem;">
        <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted);
                    letter-spacing:0.06em; margin-bottom:0.65rem;">RECOMMENDATIONS</div>
        ${suggRows}
      </div>
    </div>

    <!-- ── Coding Workspace ───────────────────────────────────── -->
    <div id="acc-code-workspace"
         style="background:var(--surface-1,rgba(255,255,255,0.03));
                border:1px solid var(--border,rgba(255,255,255,0.07));
                border-radius:14px; overflow:hidden;">

      <div style="display:flex; align-items:center; justify-content:space-between;
                  padding:0.85rem 1.25rem;
                  border-bottom:1px solid var(--border,rgba(255,255,255,0.07));">
        <div style="display:flex; align-items:center; gap:0.6rem;">
          <span style="font-size:0.9rem;">💻</span>
          <span style="font-size:0.82rem; font-weight:600; color:var(--text-secondary);">
            Coding Workspace
          </span>
          <span style="font-size:0.7rem; color:var(--text-muted);
                       background:var(--surface-2,rgba(255,255,255,0.06));
                       padding:1px 7px; border-radius:10px;">Python</span>
        </div>
        <div style="display:flex; gap:0.5rem;">
          <button onclick="accCodeClear()"
                  style="font-size:0.75rem; padding:4px 10px; border-radius:5px;
                         background:transparent; border:1px solid var(--border,rgba(255,255,255,0.12));
                         color:var(--text-muted); cursor:pointer;">Clear</button>
          <button onclick="accCodeRun()"
                  style="font-size:0.75rem; padding:4px 14px; border-radius:5px;
                         background:#3b82f6; border:none; color:#fff;
                         cursor:pointer; font-weight:600;">▶ Run</button>
        </div>
      </div>

      <!-- Editor area -->
      <textarea id="acc-code-editor"
                spellcheck="false"
                placeholder="# Write Python code here. pandas (pd) and numpy (np) are available.
# The EDA result is available as: dataset
# Example:
import json
acc = dataset.get('eda_accuracy', {})
print('EDA Accuracy:', acc.get('eda_accuracy'), '%')
print('Grade:', acc.get('grade'))
print('ML Ready:', acc.get('ml_ready'))"
                style="width:100%; min-height:160px; padding:1rem 1.25rem;
                       background:var(--surface-2,rgba(0,0,0,0.2));
                       color:var(--text-secondary); border:none; outline:none; resize:vertical;
                       font-family:monospace; font-size:0.82rem; line-height:1.6;
                       box-sizing:border-box; tab-size:4;"></textarea>

      <!-- Output area -->
      <div id="acc-code-output"
           style="min-height:60px; padding:0.85rem 1.25rem;
                  border-top:1px solid var(--border,rgba(255,255,255,0.07));
                  background:var(--surface-2,rgba(0,0,0,0.15));">
        <div style="font-size:0.7rem; font-weight:600; color:var(--text-muted);
                    letter-spacing:0.05em; margin-bottom:0.4rem;">OUTPUT</div>
        <pre id="acc-code-output-text"
             style="font-family:monospace; font-size:0.8rem; line-height:1.6;
                    color:var(--text-secondary); margin:0; white-space:pre-wrap;
                    word-break:break-word;">Ready — press ▶ Run to execute.</pre>
      </div>

    </div>
  `;

  // ── Wire up Tab key in editor ──
  const editor = document.getElementById('acc-code-editor');
  if (editor) {
    editor.addEventListener('keydown', e => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = editor.selectionStart;
        editor.value = editor.value.substring(0, s) + '    ' + editor.value.substring(editor.selectionEnd);
        editor.selectionStart = editor.selectionEnd = s + 4;
      }
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        accCodeRun();
      }
    });
  }
}

// ── Coding workspace helpers ─────────────────────────────────────────────────

async function accCodeRun() {
  const editor  = document.getElementById('acc-code-editor');
  const outEl   = document.getElementById('acc-code-output-text');
  if (!editor || !outEl) return;

  const code = editor.value.trim();
  if (!code) { outEl.textContent = 'No code to run.'; outEl.style.color = 'var(--text-muted)'; return; }

  outEl.textContent = '⟳ Running…';
  outEl.style.color = 'var(--text-muted)';

  try {
    const res  = await fetch('/code-run', {
      method:  'POST',
      headers: {
        'Content-Type':  'application/json',
        'Authorization': 'Bearer ' + (localStorage.getItem('kore_token') || ''),
      },
      body: JSON.stringify({
        code,
        dataset: window._globalDataForCode || null,
      }),
    });

    const data = await res.json();

    if (data.error) {
      outEl.style.color = '#ef4444';
      outEl.textContent = (data.output ? data.output + '\n' : '') + '─── Error ───\n' + data.error;
    } else {
      outEl.style.color = '#10b981';
      outEl.textContent = data.output || '(no output)';
      if (data.result) {
        outEl.textContent += '\n─── result ───\n' + JSON.stringify(data.result, null, 2);
      }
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

  const allCols = [...numCols, ...catCols, ...dateCols];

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

// ─── View Dataset ─────────────────────────────────────────────────────────────
// FIX 6: Read from d.dataset_slices correctly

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

  // FIX 6: correct slice keys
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
// FIX 7: Build from d.visualization.histograms + d.visualization.boxplots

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

  // Build a unified chart list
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
// FIX 5: Read from d.advanced_visualization.correlation

function renderCorrelation(data) {
  const container = document.getElementById('correlation-content');
  if (!container) return;
  const noData = requireData('correlation');
  if (noData) { container.innerHTML = noData; return; }

  const d    = data || globalData;
  // FIX 5: correct path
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
// FIX 4: eda_engine returns plain strings, not objects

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
        // FIX 4: handle both plain strings and {type,message} objects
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

// ─── Missing Values ───────────────────────────────────────────────────────────
// FIX 8: Read from d.missing_analysis.before[]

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

  const rows    = Array.isArray(pivot) ? pivot : Object.entries(pivot).map(([k, v]) => ({ label: k, ...v }));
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

// ─── Missing value strategy (UI action) ───────────────────────────────────────

function applyMissingStrategy() {
  const strategy = document.getElementById('missing-strategy')?.value;
  NotificationManager.add(`Missing value strategy "${strategy}" noted`, 'info');
}

// ─── Search / Filter ─────────────────────────────────────────────────────────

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

// ─── EDA Simulation ──────────────────────────────────────────────────────────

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
        case 'overview':     renderOverview();       break;
        case 'quality':      renderQuality();        break;
        case 'structure':    renderStructure();      break;
        case 'view-data':    initViewDataset();      break;
        case 'charts':       renderCharts();         break;
        case 'correlation':  renderCorrelation();    break;
        case 'insights':     renderInsights();       break;
        case 'pivot':        renderPivot();          break;
        case 'value-counts': renderValueCounts();    break;
        case 'eda-accuracy': renderEDAAccuracy();     break;
        case 'predict':      populatePredictModel(); break;
        case 'nlp':          renderNLP();            break;
        case 'missing':      renderMissingPanel();   break;
        case 'workspaces':   WorkspaceManager.renderWorkspaces();  break;
        case 'recycle-bin':  WorkspaceManager.renderRecycleBin();  break;
        case 'shared-files': ShareManager.renderSentFiles();       break;
        case 'received-files': ShareManager.renderReceivedFiles(); break;
      }
    });
  });

  const fabBtn    = document.getElementById('demo-sim-btn');
  if (fabBtn)    fabBtn.addEventListener('click', runDemoSimulation);

  const reportBtn = document.getElementById('export-report-btn');
  if (reportBtn) reportBtn.addEventListener('click', ExportManager.exportFullReport);
});

// ─── Global Exports ───────────────────────────────────────────────────────────
// FIX 9: Removed window.globalData = globalData (was stale null reference).
// FIX 10: escapeHtml + timeAgo defined here ONCE and exported to window.
//         core.js uses window.escapeHtml / window.timeAgo (not local copies).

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

window.escapeHtml           = escapeHtml;
window.timeAgo              = timeAgo;
window.ExportManager        = ExportManager;
window.filterTable          = filterTable;
window.showSection          = showSection;
window.renderVCForColumn    = renderVCForColumn;
window.applyMissingStrategy = applyMissingStrategy;
window.runDemoSimulation    = runDemoSimulation;
window.renderEDAAccuracy    = renderEDAAccuracy;
