/**
 * ml.js — Kore_data-ex  ML Studio  v1.0
 *
 * WIRING (already done in the home.html you provided):
 * ─────────────────────────────────────────────────────
 * ✓ <section id="section-ml-studio"> exists in home.html
 * ✓ nav-item data-section="ml-studio" exists in sidebar
 * ✓ sectionTitles['ml-studio'] = 'ML Studio' is set
 * ✓ MLStudio.init() called on nav click
 * ✓ <script src="/static/Js/ml.js"></script> loaded
 *
 * BACKEND WIRING (add 2 lines to main.py):
 * ─────────────────────────────────────────
 *   from ml_routes import ml_router
 *   app.include_router(ml_router)
 *
 * DATA FLOW:
 * ─────────────────────────────────────────
 * User uploads file → eda.js sets window._globalDataForCode
 * User opens ML Studio → MLStudio.init() reads that global
 * User clicks Recommend → POST /ml/recommend with dataset rows
 * User clicks Train → POST /ml/train → metrics rendered
 * User clicks Auto → POST /ml/auto → top-3 compared
 */

/* global escapeHtml, NotificationManager */

const MLStudio = (() => {
  'use strict';

  // ── State ──────────────────────────────────────────────────────────────────
  let _recs        = [];   // recommendation list from server
  let _trainResult = null; // last train result
  let _autoResults = [];   // all auto-train results
  let _taskType    = 'classification';
  let _targetCol   = null;
  let _selectedKey = null;
  let _hp          = {};   // current hyperparams

  // ── Helpers ────────────────────────────────────────────────────────────────
  const _tok = () => localStorage.getItem('kore_token') || '';
  const _hdr = () => ({ 'Authorization': 'Bearer ' + _tok(), 'Content-Type': 'application/json' });
  const _esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');

  function _toast(msg, type = 'info') {
    if (window.NotificationManager) { window.NotificationManager.add(msg, type); return; }
    console.log(`[MLStudio] ${type}: ${msg}`);
  }

  function _getGD() {
    return window._globalDataForCode || null;
  }

  function _buildPayload() {
    const gd = _getGD();
    if (!gd) return null;

    // Prefer full raw rows stored by eda.js, fall back to dataset_slices
    let rows = gd._raw_rows || [];
    if (!rows.length) {
      const slices = gd.dataset_slices || {};
      rows = slices.head?.['100'] || slices.head?.['75'] || slices.head?.['50'] || [];
    }
    if (!rows.length) return null;

    // Strip internal _section / EDA meta keys
    const skipKeys = new Set(['_section', '_eda_meta']);
    const cleanRows = rows.map(r => {
      const out = {};
      for (const k of Object.keys(r)) { if (!skipKeys.has(k)) out[k] = r[k]; }
      return out;
    });
    const columns = Object.keys(cleanRows[0] || {});
    if (!columns.length) return null;
    return { data: cleanRows, columns };
  }

  function _qColor(v) {
    if (v == null) return 'var(--text-muted)';
    if (v >= 90) return '#10b981';
    if (v >= 75) return '#3b82f6';
    if (v >= 60) return '#f59e0b';
    return '#ef4444';
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  INIT — builds the entire section
  // ══════════════════════════════════════════════════════════════════════════

  function init() {
    const sec = document.getElementById('section-ml-studio');
    if (!sec) return;
    sec.innerHTML = _buildShell();
    _checkData();
  }

  function _checkData() {
    const gd = _getGD();
    if (!gd) { _showState('no-data'); return; }
    _showState('configure');
    _populateTargets(gd);
  }

  function _showState(state) {
    ['no-data','configure','loading','results'].forEach(s => {
      const el = document.getElementById(`mls-${s}`);
      if (el) el.style.display = s === state ? '' : 'none';
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  SHELL HTML
  // ══════════════════════════════════════════════════════════════════════════

  function _buildShell() {
    return `
<style>
/* ── ML Studio scoped styles — zero collision with theme.css ── */
.mls-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;margin-bottom:1.5rem}
.mls-title{font-family:var(--font-display);font-size:1.3rem;font-weight:800;letter-spacing:-.03em;background:linear-gradient(120deg,#3b82f6,#10b981);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}
.mls-sub{font-size:.8rem;color:var(--text-muted);margin-top:2px}
.mls-crumbs{display:flex;align-items:center;gap:.5rem;font-size:.74rem;color:var(--text-muted);margin-bottom:1.5rem;flex-wrap:wrap}
.mls-crumb{padding:4px 12px;border-radius:20px;border:1px solid var(--border);transition:all .2s}
.mls-crumb.active{background:var(--accent-dim);border-color:var(--accent);color:var(--accent);font-weight:600}
.mls-crumb.done{background:var(--accent-2-dim);border-color:var(--accent-2);color:var(--accent-2)}
.mls-crumb-sep{color:var(--border-strong)}
.mls-card{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:1.5rem;margin-bottom:1.25rem}
.mls-card-title{font-size:.72rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.07em;margin-bottom:1rem;display:flex;align-items:center;gap:6px}
.mls-field{margin-bottom:1rem}
.mls-field label{display:block;font-size:.75rem;font-weight:600;color:var(--text-muted);margin-bottom:5px;letter-spacing:.03em}
.mls-select,.mls-input{width:100%;padding:9px 12px;background:var(--surface-2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-body);font-size:.875rem;outline:none;transition:border-color .2s}
.mls-select:focus,.mls-input:focus{border-color:var(--accent)}
.mls-task-grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
.mls-task-btn{padding:10px 6px;border:1px solid var(--border);background:var(--surface-2);border-radius:8px;color:var(--text-muted);font-size:.78rem;font-weight:600;font-family:var(--font-body);cursor:pointer;text-align:center;transition:all .2s;line-height:1.4}
.mls-task-btn.sel{background:var(--accent-dim);border-color:var(--accent);color:var(--accent)}
.mls-rec-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:1rem;margin-bottom:1.25rem}
.mls-rec-card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:1.1rem;cursor:pointer;transition:all .2s;position:relative;overflow:hidden}
.mls-rec-card:hover{border-color:var(--accent);transform:translateY(-2px);box-shadow:0 6px 20px rgba(59,130,246,.12)}
.mls-rec-card.sel{border-color:var(--accent);background:var(--accent-dim)}
.mls-rec-card.top::before{content:'⭐ TOP';position:absolute;top:0;right:0;background:linear-gradient(135deg,#f59e0b,#ef4444);color:#fff;font-size:.6rem;font-weight:800;letter-spacing:.06em;padding:3px 10px;border-radius:0 10px 0 10px}
.mls-rec-hdr{display:flex;align-items:flex-start;gap:10px;margin-bottom:.6rem}
.mls-rec-icon{font-size:1.5rem;flex-shrink:0}
.mls-rec-name{font-weight:700;font-size:.9rem;margin-bottom:2px}
.mls-rec-cat{font-size:.7rem;font-weight:600;padding:2px 7px;border-radius:4px;display:inline-block}
.mls-rec-cat.ml{background:rgba(59,130,246,.15);color:var(--accent)}
.mls-rec-cat.dl{background:rgba(139,92,246,.15);color:#a78bfa}
.mls-score-bar{height:5px;border-radius:3px;background:var(--surface-2);overflow:hidden;margin:.6rem 0}
.mls-score-fill{height:100%;border-radius:3px;background:linear-gradient(90deg,var(--accent),var(--accent-2));transition:width .6s ease}
.mls-rec-desc{font-size:.78rem;color:var(--text-muted);line-height:1.5;margin-bottom:.5rem}
.mls-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:.4rem}
.mls-chip{font-size:.65rem;font-weight:600;padding:2px 7px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border);color:var(--text-muted)}
.mls-chip.r{color:var(--accent-2);border-color:rgba(16,185,129,.3);background:rgba(16,185,129,.07)}
.mls-chip.w{color:var(--warning);border-color:rgba(245,158,11,.3);background:rgba(245,158,11,.07)}
.mls-metrics-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:1rem;margin-bottom:1.25rem}
.mls-metric{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:1rem;text-align:center}
.mls-metric-val{font-family:var(--font-mono);font-size:1.5rem;font-weight:700;margin-bottom:2px}
.mls-metric-lbl{font-size:.7rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:.05em}
.mls-metric-sub{font-size:.68rem;color:var(--text-dim);margin-top:2px}
.mls-fi-row{display:flex;align-items:center;gap:10px;padding:5px 0;border-bottom:1px solid var(--border);font-size:.8rem}
.mls-fi-row:last-child{border-bottom:none}
.mls-fi-name{width:150px;flex-shrink:0;color:var(--text-secondary);font-family:var(--font-mono);font-size:.74rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mls-fi-bar-wrap{flex:1;height:8px;background:var(--surface-2);border-radius:4px;overflow:hidden}
.mls-fi-bar{height:100%;background:linear-gradient(90deg,var(--accent),var(--accent-2));border-radius:4px;transition:width .5s ease}
.mls-fi-val{width:55px;text-align:right;font-family:var(--font-mono);font-size:.7rem;color:var(--text-muted);flex-shrink:0}
.mls-pred-table{width:100%;border-collapse:collapse;font-size:.8rem}
.mls-pred-table th{background:var(--surface-2);padding:8px 12px;text-align:left;font-size:.7rem;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);border-bottom:1px solid var(--border)}
.mls-pred-table td{padding:7px 12px;border-bottom:1px solid var(--border);color:var(--text-secondary)}
.mls-pred-table tr:hover td{background:var(--surface-2)}
.mls-ok{color:var(--accent-2);font-weight:600}
.mls-err{color:var(--danger);font-weight:600}
.mls-compare-table{width:100%;border-collapse:collapse;font-size:.82rem}
.mls-compare-table th{background:var(--surface-2);padding:9px 14px;text-align:left;font-size:.72rem;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);border-bottom:1px solid var(--border)}
.mls-compare-table td{padding:9px 14px;border-bottom:1px solid var(--border)}
.mls-compare-best td{background:var(--accent-dim)!important;color:var(--accent)!important;font-weight:700}
.mls-hp-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.mls-explain{background:var(--surface-2);border-left:3px solid var(--accent);border-radius:0 8px 8px 0;padding:1rem 1.25rem;font-size:.83rem;color:var(--text-secondary);line-height:1.7;margin-bottom:1.25rem}
.mls-profile-row{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:1.25rem}
.mls-profile-chip{font-size:.72rem;font-weight:600;padding:4px 12px;border-radius:20px;border:1px solid var(--border);background:var(--surface-2);color:var(--text-secondary);display:flex;align-items:center;gap:5px}
.mls-spinner{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:5rem;gap:1rem;color:var(--text-muted);font-size:.88rem}
.mls-ring{width:48px;height:48px;border-radius:50%;border:3px solid var(--border);border-top-color:var(--accent);animation:mlsSpin .8s linear infinite}
@keyframes mlsSpin{to{transform:rotate(360deg)}}
.mls-tabs{display:flex;gap:8px;margin-bottom:1rem;flex-wrap:wrap}
.mls-tab-btn{display:inline-flex;align-items:center;gap:6px;padding:8px 16px;border-radius:8px;font-family:var(--font-body);font-size:.82rem;font-weight:600;cursor:pointer;border:1px solid var(--border);background:var(--surface-2);color:var(--text-muted);transition:all .2s}
.mls-tab-btn:hover{color:var(--text);border-color:var(--border-strong)}
.mls-tab-btn.active{background:var(--accent);border-color:var(--accent);color:#fff}
.mls-tab-btn:disabled{opacity:.5;cursor:not-allowed}
.mls-btn{display:inline-flex;align-items:center;gap:7px;padding:9px 18px;border-radius:8px;font-family:var(--font-body);font-size:.83rem;font-weight:600;cursor:pointer;border:none;transition:all .2s}
.mls-btn-primary{background:var(--accent);color:#fff}
.mls-btn-primary:hover{background:#2563eb;transform:translateY(-1px)}
.mls-btn-secondary{background:var(--surface-2);border:1px solid var(--border);color:var(--text-muted)}
.mls-btn-secondary:hover{color:var(--text);border-color:var(--border-strong)}
.mls-btn-success{background:var(--accent-2);color:#fff}
.mls-btn-success:hover{background:#059669}
.mls-btn-warn{background:rgba(245,158,11,.15);color:var(--warning);border:1px solid rgba(245,158,11,.3)}
.mls-btn:disabled{opacity:.5;cursor:not-allowed;transform:none!important}
.mls-action-row{display:flex;gap:10px;flex-wrap:wrap;padding-top:1rem;border-top:1px solid var(--border);margin-top:.5rem}
.mls-divider{font-size:.7rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.07em;display:flex;align-items:center;gap:10px;margin:1.25rem 0 .75rem}
.mls-divider::after{content:'';flex:1;height:1px;background:var(--border)}
.mls-best-banner{background:var(--accent-dim);border:1px solid var(--accent);border-radius:10px;padding:.75rem 1rem;margin-bottom:1rem;font-size:.83rem;color:var(--accent);display:flex;align-items:center;gap:10px}
.mls-cluster-row{display:flex;align-items:center;gap:10px;margin-bottom:6px;font-size:.82rem}
@media(max-width:640px){
  .mls-metrics-grid{grid-template-columns:1fr 1fr}
  .mls-rec-grid{grid-template-columns:1fr}
  .mls-hp-grid{grid-template-columns:1fr}
  .mls-task-grid{grid-template-columns:1fr}
}
</style>

<!-- Header -->
<div class="mls-head">
  <div>
    <div class="mls-title">🤖 ML Studio</div>
    <div class="mls-sub">AI-powered model recommendation, training &amp; evaluation</div>
  </div>
  <button class="mls-btn mls-btn-secondary" onclick="MLStudio.reset()">↺ Reset</button>
</div>

<!-- Breadcrumb steps -->
<div class="mls-crumbs">
  <div class="mls-crumb active" id="mls-c1">① Configure</div>
  <span class="mls-crumb-sep">→</span>
  <div class="mls-crumb" id="mls-c2">② Recommendations</div>
  <span class="mls-crumb-sep">→</span>
  <div class="mls-crumb" id="mls-c3">③ Train &amp; Evaluate</div>
</div>

<!-- STATE: no-data -->
<div id="mls-no-data" style="display:none">
  <div class="empty-state">
    <div class="empty-icon">📊</div>
    <p>No dataset loaded yet. Upload a file in the <strong>Upload Dataset</strong> section first.</p>
    <button class="mls-btn mls-btn-primary" onclick="if(window.showSection)showSection('upload')">
      ⬆ Upload Dataset
    </button>
  </div>
</div>

<!-- STATE: configure -->
<div id="mls-configure" style="display:none">
  <div class="mls-card">
    <div class="mls-card-title">⚙ Step 1 — Configure Your ML Task</div>

    <div class="mls-field">
      <label>Task Type</label>
      <div class="mls-task-grid">
        <button class="mls-task-btn sel" data-task="classification" onclick="MLStudio._task('classification')">
          🎯 Classification<br><span style="font-weight:400;font-size:.7rem;color:var(--text-muted)">Predict categories</span>
        </button>
        <button class="mls-task-btn" data-task="regression" onclick="MLStudio._task('regression')">
          📈 Regression<br><span style="font-weight:400;font-size:.7rem;color:var(--text-muted)">Predict numbers</span>
        </button>
        <button class="mls-task-btn" data-task="clustering" onclick="MLStudio._task('clustering')">
          ⭕ Clustering<br><span style="font-weight:400;font-size:.7rem;color:var(--text-muted)">Find groups</span>
        </button>
      </div>
    </div>

    <div class="mls-field" id="mls-target-field">
      <label>Target Column <span style="color:var(--danger)">*</span></label>
      <select class="mls-select" id="mls-target-sel" onchange="MLStudio._onTarget(this.value)">
        <option value="">— Select target column —</option>
      </select>
      <div style="font-size:.72rem;color:var(--text-muted);margin-top:4px">
        This is the column your model will learn to predict.
      </div>
    </div>

    <div class="mls-action-row">
      <button class="mls-btn mls-btn-primary" id="mls-get-rec-btn" onclick="MLStudio.getRecommendations()">
        🔍 Get AI Recommendations
      </button>
      <button class="mls-btn mls-btn-warn" onclick="MLStudio.autoTrain()">
        ⚡ Auto Train Best Model
      </button>
    </div>
  </div>
</div>

<!-- STATE: loading -->
<div id="mls-loading" style="display:none">
  <div class="mls-spinner">
    <div class="mls-ring"></div>
    <div id="mls-load-txt">Analysing dataset…</div>
  </div>
</div>

<!-- STATE: results -->
<div id="mls-results" style="display:none">

  <!-- Explanation -->
  <div class="mls-explain" id="mls-explain"></div>

  <!-- Profile chips -->
  <div class="mls-profile-row" id="mls-profile-row"></div>

  <!-- Tab bar -->
  <div class="mls-tabs">
    <button class="mls-tab-btn active" id="mls-tb-recs"    onclick="MLStudio._tab('recs')">📋 Recommendations</button>
    <button class="mls-tab-btn"        id="mls-tb-train"   onclick="MLStudio._tab('train')">⚙ Configure &amp; Train</button>
    <button class="mls-tab-btn"        id="mls-tb-result"  onclick="MLStudio._tab('result')">📊 Results</button>
    <button class="mls-tab-btn"        id="mls-tb-compare" onclick="MLStudio._tab('compare')">🏆 Compare Models</button>
  </div>

  <!-- TAB: Recommendations -->
  <div id="mls-t-recs">
    <div class="mls-divider">AI Model Recommendations (ranked by suitability)</div>
    <div class="mls-rec-grid" id="mls-rec-grid"></div>
    <div class="mls-action-row">
      <button class="mls-btn mls-btn-secondary" onclick="MLStudio._tab('train')">→ Configure &amp; Train Selected</button>
    </div>
  </div>

  <!-- TAB: Configure & Train -->
  <div id="mls-t-train" style="display:none">
    <div class="mls-card">
      <div class="mls-card-title">🔧 Model Configuration</div>

      <div class="mls-field">
        <label>Selected Model</label>
        <select class="mls-select" id="mls-model-sel" onchange="MLStudio._onModel(this.value)"></select>
      </div>

      <div class="mls-field">
        <label>Test Set Size</label>
        <select class="mls-select" id="mls-test-size">
          <option value="0.1">10% test / 90% train</option>
          <option value="0.2" selected>20% test / 80% train (recommended)</option>
          <option value="0.3">30% test / 70% train</option>
        </select>
      </div>

      <div class="mls-divider">Hyperparameters</div>
      <div class="mls-hp-grid" id="mls-hp-grid">
        <div style="color:var(--text-muted);font-size:.8rem;grid-column:span 2">Select a model above to configure hyperparameters.</div>
      </div>

      <div class="mls-action-row">
        <button class="mls-btn mls-btn-primary" id="mls-train-btn" onclick="MLStudio.train()">▶ Train Model</button>
        <button class="mls-btn mls-btn-warn"    onclick="MLStudio.autoTrain()">⚡ Auto Train Top-3</button>
      </div>
    </div>
  </div>

  <!-- TAB: Results -->
  <div id="mls-t-result" style="display:none">
    <div id="mls-result-panel">
      <div class="empty-state" style="padding:2rem">
        <div class="empty-icon">📊</div>
        <p>Train a model to see results here.</p>
      </div>
    </div>
  </div>

  <!-- TAB: Compare -->
  <div id="mls-t-compare" style="display:none">
    <div id="mls-compare-panel">
      <div class="empty-state" style="padding:2rem">
        <div class="empty-icon">🏆</div>
        <p>Run <strong>Auto Train Top-3</strong> to compare multiple models side by side.</p>
      </div>
    </div>
  </div>

</div><!-- /mls-results -->
`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  TARGET COLUMN POPULATION
  // ══════════════════════════════════════════════════════════════════════════

  function _populateTargets(gd) {
    const sel = document.getElementById('mls-target-sel');
    if (!sel) return;
    const ov   = gd.overview || {};
    const cols = [...(ov.numeric_columns || []), ...(ov.categorical_columns || [])];
    sel.innerHTML = '<option value="">— Select target column —</option>' +
      cols.map(c => `<option value="${_esc(c)}">${_esc(c)}</option>`).join('');
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  TASK & TARGET HANDLERS
  // ══════════════════════════════════════════════════════════════════════════

  function _task(t) {
    _taskType = t;
    document.querySelectorAll('.mls-task-btn').forEach(b =>
      b.classList.toggle('sel', b.dataset.task === t));
    const tf = document.getElementById('mls-target-field');
    if (tf) tf.style.display = t === 'clustering' ? 'none' : '';
  }

  function _onTarget(v) { _targetCol = v || null; }

  // ══════════════════════════════════════════════════════════════════════════
  //  GET RECOMMENDATIONS
  // ══════════════════════════════════════════════════════════════════════════

  async function getRecommendations() {
    const pl = _buildPayload();
    if (!pl) { _toast('No dataset loaded', 'error'); return; }
    if (_taskType !== 'clustering' && !_targetCol) {
      _toast('Please select a target column first', 'error'); return;
    }
    _showState('loading'); _setLoadTxt('Analysing dataset with AI…');
    try {
      const res  = await fetch('/ml/recommend', {
        method: 'POST', headers: _hdr(),
        body: JSON.stringify({...pl, target_col: _targetCol, task_hint: _taskType}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Recommendation failed');
      _recs        = data.recommendations || [];
      _selectedKey = data.auto_top_key;
      _renderResultsShell(data);
      _showState('results'); _tab('recs'); _crumb(2);
      _toast(`${_recs.length} model recommendations ready`, 'success');
    } catch (err) {
      _showState('configure');
      _toast('Recommendation error: ' + err.message, 'error');
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  RENDER RESULTS SHELL (explanation + profile + recs)
  // ══════════════════════════════════════════════════════════════════════════

  function _renderResultsShell(data) {
    // Explanation
    const expEl = document.getElementById('mls-explain');
    if (expEl) expEl.textContent = data.explanation || '';

    // Profile chips
    const prof  = data.dataset_profile || {};
    const pEl   = document.getElementById('mls-profile-row');
    if (pEl) {
      const chips = [
        {icon:'📋', label:`${(prof.n_rows||0).toLocaleString()} rows`},
        {icon:'📐', label:`${prof.n_cols||0} columns`},
        {icon:'🔢', label:`${prof.n_numeric||0} numeric`},
        {icon:'🔤', label:`${prof.n_categorical||0} categorical`},
        {icon:'🎯', label:`Task: ${data.task_type||'—'}`},
        {icon:'⚠', label:`Missing: ${prof.missing_pct||0}%`},
        {icon:'📊', label:prof.class_balance||'—'},
      ];
      pEl.innerHTML = chips.map(c =>
        `<div class="mls-profile-chip">${c.icon} ${_esc(c.label)}</div>`
      ).join('');
    }

    // Recommendation cards
    const grid = document.getElementById('mls-rec-grid');
    if (grid) grid.innerHTML = _recs.map((r, i) => _recCard(r, i === 0)).join('');

    // Populate model select
    const sel = document.getElementById('mls-model-sel');
    if (sel) {
      sel.innerHTML = _recs.map(r =>
        `<option value="${_esc(r.model_key)}" ${r.model_key===_selectedKey?'selected':''}>
           ${r.icon||''} ${_esc(r.name)} (${_esc(r.category)})
         </option>`
      ).join('');
      _onModel(_selectedKey || _recs[0]?.model_key);
    }
  }

  function _recCard(r, isTop) {
    const sc     = r.score;
    const scCol  = sc >= 80 ? '#10b981' : sc >= 60 ? '#3b82f6' : '#f59e0b';
    const catCls = r.category === 'Deep Learning' ? 'dl' : 'ml';
    const spd    = {fast:'🚀 Fast', medium:'⚡ Medium', slow:'🐢 Slow'}[r.speed] || r.speed;
    const cmp    = {low:'Simple', medium:'Moderate', high:'Complex'}[r.complexity] || r.complexity;
    return `
<div class="mls-rec-card ${isTop?'top':''} ${r.model_key===_selectedKey?'sel':''}"
     id="mls-rc-${_esc(r.model_key)}"
     onclick="MLStudio._pickModel('${_esc(r.model_key)}')">
  <div class="mls-rec-hdr">
    <div class="mls-rec-icon">${r.icon||'🤖'}</div>
    <div style="flex:1;min-width:0">
      <div class="mls-rec-name">${_esc(r.name)}</div>
      <span class="mls-rec-cat ${catCls}">${_esc(r.category)}</span>
    </div>
    <div style="font-family:var(--font-mono);font-size:1.05rem;font-weight:800;color:${scCol};flex-shrink:0">${sc}</div>
  </div>
  <div class="mls-score-bar"><div class="mls-score-fill" style="width:${sc}%"></div></div>
  <div class="mls-rec-desc">${_esc(r.description)}</div>
  <div style="font-size:.72rem;color:var(--text-muted);margin-bottom:.4rem">${spd} · ${cmp}</div>
  <div class="mls-chips">
    ${(r.reasons||[]).slice(0,2).map(x=>`<span class="mls-chip r">✓ ${_esc(x.slice(0,45))}</span>`).join('')}
    ${(r.warnings||[]).slice(0,1).map(x=>`<span class="mls-chip w">⚠ ${_esc(x.slice(0,45))}</span>`).join('')}
  </div>
</div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  MODEL SELECTION + HYPERPARAMS
  // ══════════════════════════════════════════════════════════════════════════

  function _pickModel(key) {
    _selectedKey = key;
    document.querySelectorAll('.mls-rec-card').forEach(c =>
      c.classList.toggle('sel', c.id === `mls-rc-${key}`));
    const sel = document.getElementById('mls-model-sel');
    if (sel) sel.value = key;
    _onModel(key);
  }

  function _onModel(key) {
    if (!key) return;
    _selectedKey = key;
    const rec = _recs.find(r => r.model_key === key);
    if (!rec) return;
    _hp = { ...(rec.hyperparams || {}) };
    _renderHPs(rec);
  }

  function _renderHPs(rec) {
    const grid = document.getElementById('mls-hp-grid');
    if (!grid) return;
    const hp = rec.hyperparams || {};
    if (!Object.keys(hp).length) {
      grid.innerHTML = '<div style="color:var(--text-muted);font-size:.8rem;grid-column:span 2">No hyperparameters to configure for this model.</div>';
      return;
    }
    grid.innerHTML = Object.entries(hp).map(([k, v]) => {
      const id = `mls-hp-${k}`;
      if (k === 'kernel')    return _hpSelect(id, k, v, ['rbf','linear','poly']);
      if (k === 'activation') return _hpSelect(id, k, v, ['relu','tanh','logistic']);
      if (k === 'criterion')  return _hpSelect(id, k, v, ['gini','entropy']);
      if (k === 'hidden_layer_sizes') return `
        <div>
          <label style="display:block;font-size:.75rem;font-weight:600;color:var(--text-muted);margin-bottom:4px">${_esc(k)} (comma-separated)</label>
          <input class="mls-input" id="${id}" value="${Array.isArray(v)?v.join(','):v}"
                 onchange="MLStudio._setHp('${k}',this.value.split(',').map(Number))">
        </div>`;
      return `
        <div>
          <label style="display:block;font-size:.75rem;font-weight:600;color:var(--text-muted);margin-bottom:4px">${_esc(k)}</label>
          <input class="mls-input" id="${id}" type="${typeof v==='number'?'number':'text'}" step="any" value="${v}"
                 onchange="MLStudio._setHp('${k}',isNaN(+this.value)?this.value:+this.value)">
        </div>`;
    }).join('');
  }

  function _hpSelect(id, k, v, opts) {
    return `<div>
      <label style="display:block;font-size:.75rem;font-weight:600;color:var(--text-muted);margin-bottom:4px">${_esc(k)}</label>
      <select class="mls-select" id="${id}" onchange="MLStudio._setHp('${k}',this.value)">
        ${opts.map(o=>`<option value="${o}" ${o===v?'selected':''}>${o}</option>`).join('')}
      </select>
    </div>`;
  }

  function _setHp(k, v) { _hp[k] = v; }

  // ══════════════════════════════════════════════════════════════════════════
  //  TRAIN SELECTED MODEL
  // ══════════════════════════════════════════════════════════════════════════

  async function train() {
    if (!_selectedKey) { _toast('Select a model first', 'error'); return; }
    const pl = _buildPayload();
    if (!pl) { _toast('No dataset loaded', 'error'); return; }
    const testSize = parseFloat(document.getElementById('mls-test-size')?.value || '0.2');
    const btn = document.getElementById('mls-train-btn');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Training…'; }
    _toast(`Training ${_selectedKey}…`, 'info');
    try {
      const res  = await fetch('/ml/train', {
        method: 'POST', headers: _hdr(),
        body: JSON.stringify({
          ...pl,
          target_col:  _targetCol,
          task_hint:   _taskType,        // FIX: pass task type so backend knows regression vs classification
          model_key:   _selectedKey,
          hyperparams: _hp,
          test_size:   testSize,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Training failed');
      _trainResult = data;
      _renderResults(data);
      _tab('result'); _crumb(3);
      _toast(`✓ Training complete — ${data.model_name}`, 'success');
    } catch (err) {
      _toast('Training error: ' + err.message, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '▶ Train Model'; }
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  AUTO TRAIN TOP-3
  // ══════════════════════════════════════════════════════════════════════════

  async function autoTrain() {
    const pl = _buildPayload();
    if (!pl) { _toast('No dataset loaded', 'error'); return; }
    // Sync target col from configure panel if results not open yet
    const tSel = document.getElementById('mls-target-sel');
    if (tSel && !_targetCol) _targetCol = tSel.value || null;
    if (_taskType !== 'clustering' && !_targetCol) {
      _toast('Select a target column first', 'error'); return;
    }
    _showState('loading'); _setLoadTxt('⚡ Auto-training top 3 models…');
    try {
      const res  = await fetch('/ml/auto', {
        method: 'POST', headers: _hdr(),
        body: JSON.stringify({...pl, target_col:_targetCol, task_hint:_taskType}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Auto-train failed');

      _autoResults = data.all_results || [];
      _trainResult = data.best_result;
      _recs = data.recommendations?.recommendations || [];
      _selectedKey = data.best_result?.model_key;

      _renderResultsShell(data.recommendations || {});
      _showState('results');
      _renderResults(data.best_result);
      _renderCompare(_autoResults, data.best_result);
      _tab('compare'); _crumb(3);
      _toast(`✓ Auto-train complete. Best: ${data.best_result?.model_name}`, 'success');
    } catch (err) {
      _showState('configure');
      _toast('Auto-train error: ' + err.message, 'error');
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  RENDER TRAINING RESULTS
  // ══════════════════════════════════════════════════════════════════════════

  function _renderResults(data) {
    const panel = document.getElementById('mls-result-panel');
    if (!panel || !data) return;

    const task    = data.task_type || 'unknown';
    const metrics = data.metrics   || {};
    const fi      = data.feature_importance || [];
    const preds   = data.sample_predictions || [];
    const cv      = data.cv_score;

    // Metric cards
    let mcHtml = '';
    if (task === 'regression') {
      mcHtml = [
        _mcard('R² Score',  metrics.r2_score, 'Higher is better', '#10b981'),
        _mcard('RMSE',      metrics.rmse,     'Root Mean Squared Error', '#f59e0b'),
        _mcard('MAE',       metrics.mae,      'Mean Absolute Error', '#3b82f6'),
        cv != null ? _mcard('CV Score', cv, `±${data.cv_std||0} (cross-val)`, '#8b5cf6') : '',
      ].join('');
    } else if (task === 'classification') {
      mcHtml = [
        _mcard('Accuracy',  metrics.accuracy,  'Overall correct', '#10b981', true),
        _mcard('F1 Score',  metrics.f1_score,  'Harmonic mean P/R', '#3b82f6', true),
        _mcard('Precision', metrics.precision, 'TP/(TP+FP)', '#f59e0b', true),
        _mcard('Recall',    metrics.recall,    'TP/(TP+FN)', '#8b5cf6', true),
        metrics.roc_auc != null ? _mcard('ROC AUC', metrics.roc_auc, 'Area under curve', '#ec4899', true) : '',
        cv != null ? _mcard('CV Score', cv, `±${data.cv_std||0}`, '#06b6d4', true) : '',
      ].join('');
    } else if (task === 'clustering') {
      mcHtml = [
        _mcard('Clusters',  metrics.n_clusters,      'Groups found', '#10b981'),
        _mcard('Noise Pts', metrics.n_noise,          'Outlier points', '#f59e0b'),
        metrics.silhouette_score != null ? _mcard('Silhouette', metrics.silhouette_score, 'Cluster quality (-1 to 1)', '#3b82f6') : '',
      ].join('');
    }

    // Feature importance
    let fiHtml = '<div style="color:var(--text-muted);font-size:.82rem;padding:.5rem 0">Feature importance not available for this model type.</div>';
    if (fi.length) {
      const maxV = fi[0]?.importance || 1;
      fiHtml = fi.slice(0, 15).map(f => `
        <div class="mls-fi-row">
          <div class="mls-fi-name" title="${_esc(f.feature)}">${_esc(f.feature)}</div>
          <div class="mls-fi-bar-wrap"><div class="mls-fi-bar" style="width:${(f.importance/maxV*100).toFixed(1)}%"></div></div>
          <div class="mls-fi-val">${f.importance.toFixed(4)}</div>
        </div>`).join('');
    }

    // Sample predictions
    let predsHtml = '';
    if (preds.length && task !== 'clustering') {
      const hdr = task === 'classification'
        ? '<th>Actual</th><th>Predicted</th><th>Result</th>'
        : '<th>Actual</th><th>Predicted</th><th>Error</th>';
      const rows = preds.map(p => {
        if (task === 'classification') {
          return `<tr><td>${_esc(p.actual)}</td><td>${_esc(p.predicted)}</td>
            <td class="${p.correct?'mls-ok':'mls-err'}">${p.correct?'✓':'✗'}</td></tr>`;
        }
        return `<tr>
          <td style="font-family:var(--font-mono)">${p.actual}</td>
          <td style="font-family:var(--font-mono)">${p.predicted}</td>
          <td style="font-family:var(--font-mono);color:var(--text-muted)">${p.error}</td>
        </tr>`;
      }).join('');
      predsHtml = `
        <div class="mls-divider">Sample Predictions (first 25)</div>
        <div class="table-wrap">
          <table class="mls-pred-table">
            <thead><tr>${hdr}</tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    }

    // Cluster distribution
    let clHtml = '';
    if (task === 'clustering' && metrics.cluster_distribution) {
      const total = Object.values(metrics.cluster_distribution).reduce((a,b)=>a+b,0);
      clHtml = `<div class="mls-divider">Cluster Distribution</div>` +
        Object.entries(metrics.cluster_distribution).map(([k,v]) => `
          <div class="mls-cluster-row">
            <div style="width:90px;color:var(--text-muted)">Cluster ${k==='-1'?'(noise)':k}</div>
            <div style="flex:1;height:8px;background:var(--surface-2);border-radius:4px;overflow:hidden">
              <div style="height:100%;width:${(v/total*100).toFixed(1)}%;background:${k==='-1'?'var(--danger)':'linear-gradient(90deg,var(--accent),var(--accent-2))'};border-radius:4px"></div>
            </div>
            <div style="font-family:var(--font-mono);font-size:.72rem;color:var(--text-muted);width:60px;text-align:right">${v} pts</div>
          </div>`).join('');
    }

    // Build split info string
    const splitPct  = data.test_size_pct || 20;
    const trainPct  = 100 - splitPct;
    const splitInfo = data.task_type === 'clustering'
      ? `${data.dataset_size||0} total samples · Unsupervised`
      : `${data.training_samples||0} train (${trainPct}%) / ${data.test_samples||0} test (${splitPct}%) · ${data.n_features||0} features`;

    const dlBadge = data.category === 'Deep Learning'
      ? `<span style="font-size:.68rem;font-weight:700;padding:2px 8px;border-radius:4px;background:rgba(139,92,246,.15);color:#a78bfa;margin-left:6px">🧠 Deep Learning</span>`
      : '';

    const savedBadge = data.model_saved
      ? `<span style="font-size:.68rem;font-weight:700;padding:2px 8px;border-radius:4px;background:rgba(16,185,129,.1);color:var(--accent-2);margin-left:6px">💾 Saved</span>`
      : '';

    panel.innerHTML = `
      <div style="background:var(--surface-2);border:1px solid var(--accent);border-radius:10px;padding:.75rem 1rem;margin-bottom:1rem;display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span style="font-size:1.2rem">🤖</span>
        <div style="flex:1;min-width:0">
          <div style="font-weight:700;font-size:.9rem;display:flex;align-items:center;flex-wrap:wrap;gap:4px">
            ${_esc(data.model_name||data.model_key)}${dlBadge}${savedBadge}
          </div>
          <div style="font-size:.72rem;color:var(--text-muted);margin-top:2px">${_esc(splitInfo)}</div>
        </div>
      </div>
      <div class="mls-divider">Performance Metrics</div>
      <div class="mls-metrics-grid">${mcHtml}</div>
      ${clHtml}
      <div class="mls-divider">Feature Importance</div>
      <div style="background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:1rem">${fiHtml}</div>
      ${predsHtml}
      <div class="mls-action-row" style="margin-top:1rem">
        <button class="mls-btn mls-btn-secondary" onclick="MLStudio._tab('train')">← Back to Config</button>
        <button class="mls-btn mls-btn-secondary" onclick="MLStudio.exportResults()">⬇ Export JSON</button>
        ${data.model_saved ? `<button class="mls-btn mls-btn-success" onclick="MLStudio.downloadModel('${_esc(data.model_key)}')">⬇ Download Model (.joblib)</button>` : ''}
      </div>`;
  }

  function _mcard(label, val, sub, color, isPct = false) {
    const d = val == null ? '—' : isPct ? (val*100).toFixed(1)+'%' : val;
    return `<div class="mls-metric">
      <div class="mls-metric-val" style="color:${color}">${d}</div>
      <div class="mls-metric-lbl">${_esc(label)}</div>
      <div class="mls-metric-sub">${_esc(sub)}</div>
    </div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  COMPARE TABLE (auto-train)
  // ══════════════════════════════════════════════════════════════════════════

  function _renderCompare(results, best) {
    const panel = document.getElementById('mls-compare-panel');
    if (!panel || !results.length) return;
    const task  = best?.task_type || 'classification';

    const _key = r => {
      const m = r.metrics || {};
      if (task === 'regression')     return m.r2_score ?? -999;
      if (task === 'classification') return m.accuracy ?? 0;
      return m.silhouette_score ?? 0;
    };
    const keyLabel = task === 'regression' ? 'R² Score' : task === 'classification' ? 'Accuracy' : 'Silhouette';
    const sorted   = [...results].sort((a,b) => _key(b) - _key(a));

    const rows = sorted.map((r, i) => {
      const m      = r.metrics || {};
      const isBest = r.model_key === best?.model_key;
      const main   = _key(r);
      const disp   = main == null ? '—' : task === 'regression' ? main.toFixed(4) : (main*100).toFixed(1)+'%';

      let extra = '';
      if (task === 'classification') {
        extra = `<td>${m.f1_score!=null?(m.f1_score*100).toFixed(1)+'%':'—'}</td>
                 <td>${m.precision!=null?(m.precision*100).toFixed(1)+'%':'—'}</td>`;
      } else if (task === 'regression') {
        extra = `<td style="font-family:var(--font-mono)">${m.rmse?.toFixed(4)||'—'}</td>
                 <td style="font-family:var(--font-mono)">${m.mae?.toFixed(4)||'—'}</td>`;
      }

      return `<tr class="${isBest?'mls-compare-best':''}">
        <td>${i+1}</td>
        <td>${_esc(r.model_name||r.model_key)}</td>
        <td>${_esc(r.category||'—')}</td>
        <td style="font-family:var(--font-mono);font-weight:${isBest?700:400}">${disp}</td>
        ${extra}
        <td style="font-family:var(--font-mono)">${r.cv_score!=null?r.cv_score.toFixed(4):'—'}</td>
        <td>${isBest?'🏆':''}</td>
        <td>
          <button class="mls-btn mls-btn-secondary" style="padding:4px 10px;font-size:.72rem"
                  onclick="MLStudio._loadResult('${_esc(r.model_key)}')">View</button>
        </td>
      </tr>`;
    }).join('');

    let extraHdrs = '';
    if (task === 'classification') extraHdrs = '<th>F1</th><th>Precision</th>';
    else if (task === 'regression') extraHdrs = '<th>RMSE</th><th>MAE</th>';

    const mainVal = _key(best);
    const mainDisp = mainVal == null ? '—' : task === 'regression' ? mainVal.toFixed(4) : (mainVal*100).toFixed(1)+'%';

    panel.innerHTML = `
      <div class="mls-best-banner">
        <span style="font-size:1.2rem">🏆</span>
        <span>Best Model: <strong>${_esc(best?.model_name||'—')}</strong> · ${keyLabel}: <strong>${mainDisp}</strong></span>
      </div>
      <div class="table-wrap">
        <table class="mls-compare-table">
          <thead><tr>
            <th>#</th><th>Model</th><th>Category</th>
            <th>${keyLabel}</th>${extraHdrs}<th>CV Score</th><th></th><th></th>
          </tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }

  function _loadResult(key) {
    const r = _autoResults.find(x => x.model_key === key);
    if (!r) return;
    _trainResult = r;
    _renderResults(r);
    _tab('result');
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  UI HELPERS
  // ══════════════════════════════════════════════════════════════════════════

  function _tab(t) {
    const tabs = {recs:'mls-t-recs', train:'mls-t-train', result:'mls-t-result', compare:'mls-t-compare'};
    const btns = {recs:'mls-tb-recs', train:'mls-tb-train', result:'mls-tb-result', compare:'mls-tb-compare'};
    Object.entries(tabs).forEach(([k, id]) => {
      const el = document.getElementById(id);
      if (el) el.style.display = k === t ? '' : 'none';
    });
    Object.entries(btns).forEach(([k, id]) => {
      const btn = document.getElementById(id);
      if (!btn) return;
      btn.classList.toggle('active', k === t);
    });
  }

  function _crumb(active) {
    [1,2,3].forEach(n => {
      const el = document.getElementById(`mls-c${n}`);
      if (!el) return;
      el.className = 'mls-crumb' +
        (n === active ? ' active' : n < active ? ' done' : '');
    });
  }

  function _setLoadTxt(txt) {
    const el = document.getElementById('mls-load-txt');
    if (el) el.textContent = txt;
  }

  // ══════════════════════════════════════════════════════════════════════════
  //  RESET & EXPORT
  // ══════════════════════════════════════════════════════════════════════════

  function reset() {
    _recs = []; _trainResult = null; _autoResults = [];
    _taskType = 'classification'; _targetCol = null;
    _selectedKey = null; _hp = {};
    init();
  }

  function exportResults() {
    if (!_trainResult) { _toast('No results to export', 'error'); return; }
    // Strip internal fields before export
    const clean = Object.fromEntries(
      Object.entries(_trainResult).filter(([k]) => !k.startsWith('_'))
    );
    const json = JSON.stringify(clean, null, 2);
    const blob = new Blob([json], {type:'application/json'});
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url;
    a.download = `kore_ml_${_trainResult.model_key}_${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    _toast('Results exported as JSON', 'success');
  }

  async function downloadModel(modelKey) {
    const key = modelKey || _trainResult?.model_key;
    if (!key) { _toast('No model to download', 'error'); return; }
    _toast('Downloading model…', 'info');
    try {
      const res = await fetch(`/ml/download/${key}`, { headers: _hdr() });
      if (!res.ok) { const d = await res.json(); throw new Error(d.detail || 'Download failed'); }
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url;
      a.download = `kore_${key}_model.joblib`;
      a.click();
      URL.revokeObjectURL(url);
      _toast(`Model '${key}' downloaded as .joblib`, 'success');
    } catch (err) {
      _toast('Download failed: ' + err.message, 'error');
    }
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  return {
    init, reset,
    getRecommendations, train, autoTrain,
    exportResults, downloadModel,
    // Called by inline onclick in generated HTML — must be on return obj
    _task, _onTarget, _onModel, _pickModel, _setHp, _tab, _loadResult,
  };

})();

window.MLStudio = MLStudio;
