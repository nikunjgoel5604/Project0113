/**
 * ml.js — Kore_data-ex  ML Studio  v3.0
 * =========================================================
 * FIXES vs v2.0
 * ─────────────────────────────────────────────────────────
 * FIX 1  Learning curve keys: was lc.train_scores/val_scores
 *         ml_engine returns lc.train_mean/val_mean — FIXED
 *
 * FIX 2  Pred vs Actual: was data.pred_actual_scatter
 *         ml_engine returns data.pred_vs_actual = {actual:[], predicted:[]}
 *         _drawPA() rewritten to zip parallel arrays — FIXED
 *
 * FIX 3  ROC curve: was roc.fpr/tpr/auc (top-level)
 *         ml_engine returns {type, curves:[{fpr,tpr,auc}]}
 *         _drawRoc() now reads roc.curves[0] — FIXED
 *
 * FIX 4  /ml/predict endpoint now called (was missing in routes)
 *
 * FIX 5  /ml/report  endpoint now called (was missing in routes)
 *
 * FIX 6  Training history tab — calls GET /ml/history from DB
 *
 * FULL PIPELINE:
 *   Upload → EDA Accuracy → ML Studio:
 *   Step 1: Configure task type + target column
 *   Step 2: AI Recommendations (EDA-score-aware ranked cards)
 *   Step 3: Select model (recommended OR manual browse)
 *   Step 4: Configure hyperparameters + train/test split
 *   Step 5: Train → results dashboard:
 *             Metrics · Confusion Matrix · ROC Curve
 *             Feature Importance · Learning Curve
 *             Pred vs Actual (regression)
 *             Sample Predictions table
 *   Step 6: Auto-train top-3 + comparison table
 *   Step 7: Live prediction on new data
 *   Step 8: Report generation + HTML download
 *   Step 9: Model download (.joblib) + training history
 * =========================================================
 */

const MLStudio = (() => {
  'use strict';

  // ── State ────────────────────────────────────────────────────────────────────
  let _s = {
    recs:         [],
    trainResult:  null,
    autoResults:  [],
    taskType:     'classification',
    targetCol:    null,
    selectedKey:  null,
    hp:           {},
    testSize:     0.2,
    stratify:     true,
    edaScore:     null,
    profile:      null,
    savedModel:   null,   // {model_b64, scaler_b64, le_b64, feature_names}
    activeTab:    'recs',
  };

  // ── Helpers ──────────────────────────────────────────────────────────────────
  const _tok = () => localStorage.getItem('kore_token') || '';
  const _hdr = () => ({ 'Authorization': 'Bearer ' + _tok(), 'Content-Type': 'application/json' });
  const _esc = s  => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const _qc  = v  => v >= 90 ? '#10b981' : v >= 75 ? '#3b82f6' : v >= 60 ? '#f59e0b' : '#ef4444';
  const _gd  = () => window._globalDataForCode || null;

  function _edaScore() {
    const gd = _gd();
    return gd?.eda_accuracy?.eda_accuracy ?? null;
  }

  function _payload() {
    const gd = _gd();
    if (!gd) return null;
    const sl   = gd.dataset_slices || {};
    const rows = sl.head?.['100'] || sl.head?.['75'] || sl.head?.['50'] || [];
    if (!rows.length) return null;
    const clean = rows.map(r => { const o = {...r}; Object.keys(o).filter(k=>k.startsWith('_')).forEach(k=>delete o[k]); return o; });
    return { data: clean, columns: Object.keys(clean[0] || {}) };
  }

  function _toast(msg, type='info') {
    if (window.NotificationManager) { window.NotificationManager.add(msg, type); return; }
    console.log(`[ML] ${type}: ${msg}`);
  }

  function _set(id, v) { const el = document.getElementById(id); if (el && v != null) el.textContent = v; }
  function _el(id)     { return document.getElementById(id); }

  function _showPane(pane) {
    ['no-data','configure','loading','results'].forEach(p => {
      const el = _el(`mls-${p}`);
      if (el) el.style.display = p === pane ? '' : 'none';
    });
  }

  function _setLoad(txt) { _set('mls-load-txt', txt); }

  function _crumb(n) {
    [1,2,3,4].forEach(i => {
      const el = _el(`mls-c${i}`);
      if (!el) return;
      el.className = 'mls-crumb' + (i===n?' active':i<n?' done':'');
    });
  }

  function _tab(t) {
    _s.activeTab = t;
    ['recs','train','result','compare','predict','history'].forEach(k => {
      const pane = _el(`mls-t-${k}`);
      const btn  = _el(`mls-tb-${k}`);
      if (pane) pane.style.display = k===t ? '' : 'none';
      if (btn)  btn.classList.toggle('active', k===t);
    });
  }

  // ══════════════════════════════════════════════════════════════════════════════
  //  INIT
  // ══════════════════════════════════════════════════════════════════════════════

  function init() {
    const sec = document.getElementById('section-ml-studio');
    if (!sec) return;
    sec.innerHTML = _shell();
    _injectStyles();
    _check();
  }

  function _check() {
    const gd = _gd();
    if (!gd) { _showPane('no-data'); return; }
    _s.edaScore = _edaScore();
    _showPane('configure');
    _populateTargets(gd);
    _renderEdaBadge();
  }

  function _populateTargets(gd) {
    const sel  = _el('mls-target-sel');
    if (!sel) return;
    const ov   = gd.overview || {};
    const cols = [...(ov.numeric_columns||[]), ...(ov.categorical_columns||[])];
    sel.innerHTML = '<option value="">— Select target column —</option>' +
      cols.map(c => `<option value="${_esc(c)}">${_esc(c)}</option>`).join('');
  }

  function _renderEdaBadge() {
    const el = _el('mls-eda-badge');
    const sc = _s.edaScore;
    if (!el) return;
    if (sc == null) { el.textContent = 'EDA score: not computed'; el.style.color = 'var(--text-muted)'; return; }
    const c = _qc(sc);
    el.innerHTML = `EDA Accuracy: <strong style="color:${c}">${sc}%</strong> — ${sc>=75?'✓ Dataset ready for ML':'⚠ Clean data before training for best results'}`;
  }

  // ── Task & Target ─────────────────────────────────────────────────────────

  function _task(t) {
    _s.taskType = t;
    document.querySelectorAll('.mls-task-btn').forEach(b => b.classList.toggle('sel', b.dataset.task===t));
    const tf = _el('mls-target-field');
    if (tf) tf.style.display = t==='clustering' ? 'none' : '';
  }

  function _onTarget(v) { _s.targetCol = v || null; }

  // ══════════════════════════════════════════════════════════════════════════════
  //  RECOMMENDATIONS
  // ══════════════════════════════════════════════════════════════════════════════

  async function getRecommendations() {
    const pl = _payload();
    if (!pl) { _toast('No dataset loaded. Upload a file first.', 'error'); return; }
    if (_s.taskType !== 'clustering' && !_s.targetCol) { _toast('Select a target column first.', 'error'); return; }

    _showPane('loading'); _setLoad('🔍 Analysing dataset with AI…');
    try {
      const res  = await fetch('/ml/recommend', {
        method: 'POST', headers: _hdr(),
        body: JSON.stringify({ ...pl, target_col: _s.targetCol, task_hint: _s.taskType, eda_score: _s.edaScore }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Recommendation failed');

      _s.recs        = data.recommendations || [];
      _s.selectedKey = data.auto_top_key;
      _s.profile     = data.dataset_profile;

      _renderResultsShell(data);
      _showPane('results'); _tab('recs'); _crumb(2);
      _toast(`${_s.recs.length} model recommendations ready`, 'success');

    } catch(err) {
      _showPane('configure');
      _toast('Recommendation error: ' + err.message, 'error');
    }
  }

  // ── Results shell ─────────────────────────────────────────────────────────

  function _renderResultsShell(data) {
    // Explanation
    const expEl = _el('mls-explain');
    if (expEl) expEl.textContent = data.explanation || '';

    // EDA badge
    const edaEl = _el('mls-eda-result-badge');
    if (edaEl && data.eda_score_used != null) {
      const c = _qc(data.eda_score_used);
      edaEl.innerHTML = `EDA Accuracy used for ranking: <strong style="color:${c}">${data.eda_score_used}%</strong>`;
      edaEl.style.display = '';
    }

    // Profile chips
    const prof = data.dataset_profile || {};
    const pEl  = _el('mls-profile-row');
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
      pEl.innerHTML = chips.map(c=>`<div class="mls-chip-p">${c.icon} ${_esc(c.label)}</div>`).join('');
    }

    // Rec cards
    const grid = _el('mls-rec-grid');
    if (grid) grid.innerHTML = _s.recs.map((r,i) => _recCard(r, i===0)).join('');

    // Model selector in train tab
    const sel = _el('mls-model-sel');
    if (sel) {
      sel.innerHTML = _s.recs.map(r =>
        `<option value="${_esc(r.model_key)}" ${r.model_key===_s.selectedKey?'selected':''}>
           ${r.icon||'🤖'} ${_esc(r.name)} — Score: ${r.score}
         </option>`).join('');
      _onModel(_s.selectedKey || _s.recs[0]?.model_key);
    }
  }

  function _recCard(r, isTop) {
    const sc    = r.score;
    const scCol = sc>=80?'#10b981':sc>=60?'#3b82f6':'#f59e0b';
    const catCl = r.category==='Deep Learning' ? 'dl' : 'ml';
    return `
<div class="mls-rec-card ${isTop?'top':''} ${r.model_key===_s.selectedKey?'sel':''}"
     id="mls-rc-${_esc(r.model_key)}" onclick="MLStudio._pickModel('${_esc(r.model_key)}')">
  <div class="mls-rec-hdr">
    <span class="mls-rec-icon">${r.icon||'🤖'}</span>
    <div style="flex:1;min-width:0">
      <div class="mls-rec-name">${_esc(r.name)}</div>
      <span class="mls-rec-cat ${catCl}">${_esc(r.category)}</span>
    </div>
    <span style="font-family:var(--font-mono);font-size:1.05rem;font-weight:800;color:${scCol};flex-shrink:0">${sc}</span>
  </div>
  <div class="mls-sbar"><div class="mls-sfill" style="width:${sc}%"></div></div>
  <div class="mls-rec-desc">${_esc(r.description)}</div>
  <div style="font-size:.7rem;color:var(--text-muted);margin-bottom:.4rem">
    ${({fast:'🚀 Fast',medium:'⚡ Medium',slow:'🐢 Slow'}[r.speed]||r.speed)} · ${({low:'Simple',medium:'Moderate',high:'Complex'}[r.complexity]||r.complexity)}
  </div>
  <div class="mls-chips">
    ${(r.reasons||[]).slice(0,2).map(x=>`<span class="mls-chip r">✓ ${_esc(x.slice(0,55))}</span>`).join('')}
    ${(r.warnings||[]).slice(0,1).map(x=>`<span class="mls-chip w">⚠ ${_esc(x.slice(0,55))}</span>`).join('')}
  </div>
  <div style="margin-top:.6rem">
    <button class="mls-btn mls-btn-sm mls-btn-primary" onclick="event.stopPropagation();MLStudio._pickAndTrain('${_esc(r.model_key)}')">▶ Use This Model</button>
  </div>
</div>`;
  }

  // ── Model selection + HPs ────────────────────────────────────────────────

  function _pickModel(key) {
    _s.selectedKey = key;
    document.querySelectorAll('.mls-rec-card').forEach(c => c.classList.toggle('sel', c.id===`mls-rc-${key}`));
    const sel = _el('mls-model-sel');
    if (sel) sel.value = key;
    _onModel(key);
  }

  function _pickAndTrain(key) { _pickModel(key); _tab('train'); }

  function _onModel(key) {
    if (!key) return;
    _s.selectedKey = key;
    const rec = _s.recs.find(r => r.model_key === key);
    if (!rec) return;
    _s.hp = {...(rec.hyperparams||{})};
    _renderHPs(rec);
    const info = _el('mls-model-info');
    if (info) {
      info.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
          <span style="font-size:1.3rem">${rec.icon||'🤖'}</span>
          <div>
            <div style="font-weight:700;font-size:.88rem">${_esc(rec.name)}</div>
            <span class="mls-rec-cat ${rec.category==='Deep Learning'?'dl':'ml'}">${_esc(rec.category)}</span>
            <span style="font-size:.7rem;color:var(--text-muted);margin-left:8px">Score: ${rec.score}/100</span>
          </div>
        </div>
        <div style="font-size:.78rem;color:var(--text-muted);margin-top:.4rem">${_esc(rec.description)}</div>
        <div style="font-size:.72rem;color:var(--text-secondary);margin-top:.25rem">
          Best for: ${(rec.best_for||[]).join(', ')} · Limitations: ${(rec.limitations||[]).join(', ')}
        </div>`;
    }
  }

  function _renderHPs(rec) {
    const grid = _el('mls-hp-grid');
    if (!grid) return;
    const hp = rec.hyperparams || {};
    if (!Object.keys(hp).length) {
      grid.innerHTML = '<div style="color:var(--text-muted);font-size:.8rem;grid-column:span 2">No hyperparameters for this model.</div>';
      return;
    }
    grid.innerHTML = Object.entries(hp).map(([k, v]) => {
      const id = `mls-hp-${k}`;
      if (k==='kernel')     return _hpSel(id, k, v, ['rbf','linear','poly','sigmoid']);
      if (k==='activation') return _hpSel(id, k, v, ['relu','tanh','logistic','identity']);
      if (k==='criterion')  return _hpSel(id, k, v, ['gini','entropy','log_loss']);
      if (k==='weights')    return _hpSel(id, k, v, ['uniform','distance']);
      if (k==='hidden_layer_sizes') return `
        <div><label class="mls-lbl">${k} (comma-sep, e.g. 128,64)</label>
        <input class="mls-input" id="${id}" value="${Array.isArray(v)?v.join(','):v}"
               onchange="MLStudio._setHp('${k}',this.value.split(',').map(Number))"></div>`;
      return `
        <div><label class="mls-lbl">${_esc(k)}</label>
        <input class="mls-input" id="${id}" type="number" step="any" value="${v}"
               onchange="MLStudio._setHp('${k}',isNaN(+this.value)?this.value:+this.value)"></div>`;
    }).join('');
  }

  function _hpSel(id, k, v, opts) {
    return `<div><label class="mls-lbl">${_esc(k)}</label>
      <select class="mls-select" id="${id}" onchange="MLStudio._setHp('${k}',this.value)">
        ${opts.map(o=>`<option value="${o}" ${o==v?'selected':''}>${o}</option>`).join('')}
      </select></div>`;
  }

  function _setHp(k, v) { _s.hp[k] = v; }

  // ══════════════════════════════════════════════════════════════════════════════
  //  TRAIN
  // ══════════════════════════════════════════════════════════════════════════════

  async function train() {
    if (!_s.selectedKey) { _toast('Select a model first.', 'error'); return; }
    const pl = _payload();
    if (!pl) { _toast('No dataset loaded.', 'error'); return; }

    const ts  = parseFloat(_el('mls-test-size')?.value || '0.2');
    const str = _el('mls-stratify')?.checked ?? true;
    _s.testSize = ts; _s.stratify = str;

    const btn = _el('mls-train-btn');
    if (btn) { btn.disabled=true; btn.textContent='⏳ Training…'; }

    const rp = _el('mls-result-panel');
    if (rp) rp.innerHTML = `<div class="mls-train-progress">
      <div class="mls-ring"></div>
      <div>Training <strong>${_esc(_s.selectedKey)}</strong>…</div>
      <div style="font-size:.78rem;color:var(--text-muted);margin-top:.4rem">Computing metrics, charts, feature importance…</div>
    </div>`;
    _tab('result');

    try {
      const res  = await fetch('/ml/train', {
        method: 'POST', headers: _hdr(),
        body: JSON.stringify({
          ...pl,
          target_col:  _s.targetCol,
          model_key:   _s.selectedKey,
          hyperparams: _s.hp,
          test_size:   ts,
          stratify:    str,
          eda_score:   _s.edaScore,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Training failed');

      _s.trainResult = data;
      if (data.model_b64) {
        _s.savedModel = { model_b64: data.model_b64, scaler_b64: data.scaler_b64, le_b64: data.le_b64||'', feature_names: data.feature_names||[] };
      }

      _renderResults(data);
      _crumb(3);
      _toast(`✓ Training complete — ${data.model_name}`, 'success');
      _buildPredictForm();

    } catch(err) {
      if (rp) rp.innerHTML = `<div class="empty-state"><div class="empty-icon">❌</div><p>${_esc(err.message)}</p></div>`;
      _toast('Training error: ' + err.message, 'error');
    } finally {
      if (btn) { btn.disabled=false; btn.textContent='▶ Train Model'; }
    }
  }

  // ══════════════════════════════════════════════════════════════════════════════
  //  RENDER RESULTS
  // ══════════════════════════════════════════════════════════════════════════════

  function _renderResults(data) {
    const panel = _el('mls-result-panel');
    if (!panel || !data) return;

    const task    = data.task_type || 'unknown';
    const metrics = data.metrics   || {};
    const fi      = data.feature_importance || [];
    const preds   = data.sample_predictions  || [];
    const cm      = data.confusion_matrix    || {};
    const roc     = data.roc_curve           || {};
    const lc      = data.learning_curve      || {};
    // FIX 2: correct key name
    const pa      = data.pred_vs_actual      || {};

    const prColor = metrics.accuracy>=0.9||metrics.r2_score>=0.9 ? '#10b981' :
                    metrics.accuracy>=0.75||metrics.r2_score>=0.7 ? '#3b82f6' :
                    metrics.accuracy>=0.6||metrics.r2_score>=0.5  ? '#f59e0b' : '#ef4444';

    const primary = task==='regression'
      ? `R²=${metrics.r2_score?.toFixed(4)||'—'}`
      : task==='classification'
      ? `Acc=${((metrics.accuracy||0)*100).toFixed(1)}%`
      : `Sil=${metrics.silhouette_score?.toFixed(4)||'—'}`;

    // Metrics grid
    let mcHtml = '';
    if (task==='regression') {
      mcHtml = [
        _mc('R² Score',  metrics.r2_score,  'Higher=better (1=perfect)', '#10b981'),
        _mc('RMSE',      metrics.rmse,       'Root Mean Squared Error',   '#f59e0b'),
        _mc('MAE',       metrics.mae,        'Mean Absolute Error',       '#3b82f6'),
        _mc('MSE',       metrics.mse,        'Mean Squared Error',        '#8b5cf6'),
        data.cv_score!=null ? _mc('CV Score', data.cv_score, `±${data.cv_std||0} cross-val`, '#06b6d4') : '',
        metrics.mape!=null  ? _mc('MAPE',     metrics.mape+'%', 'Mean Abs % Error',          '#ec4899') : '',
      ].join('');
    } else if (task==='classification') {
      mcHtml = [
        _mc('Accuracy',  metrics.accuracy,  'Overall correct',   '#10b981', true),
        _mc('F1 Score',  metrics.f1_score,  'Harmonic mean P/R', '#3b82f6', true),
        _mc('Precision', metrics.precision, 'TP/(TP+FP)',        '#f59e0b', true),
        _mc('Recall',    metrics.recall,    'TP/(TP+FN)',        '#8b5cf6', true),
        metrics.roc_auc!=null  ? _mc('ROC AUC', metrics.roc_auc,   'Area under curve', '#ec4899', true)  : '',
        data.cv_score!=null    ? _mc('CV Score', data.cv_score,     `±${data.cv_std||0} k-fold`, '#06b6d4', true) : '',
      ].join('');
    } else {
      mcHtml = [
        _mc('Clusters',  metrics.n_clusters,      'Groups found',     '#10b981'),
        _mc('Noise Pts', metrics.n_noise,          'Outlier points',   '#f59e0b'),
        metrics.silhouette_score!=null ? _mc('Silhouette', metrics.silhouette_score,'Quality -1 to 1','#3b82f6') : '',
      ].join('');
    }

    // Feature importance
    let fiHtml = '<div style="color:var(--text-muted);font-size:.8rem">Feature importance not available for this model.</div>';
    if (fi.length) {
      const maxV = fi[0]?.importance || 1;
      fiHtml = fi.slice(0,15).map(f => `
        <div class="mls-fi-row">
          <div class="mls-fi-name" title="${_esc(f.feature)}">${_esc(f.feature)}</div>
          <div class="mls-fi-bar-w"><div class="mls-fi-bar" style="width:${(f.importance/maxV*100).toFixed(1)}%"></div></div>
          <div class="mls-fi-val">${(f.importance*100).toFixed(2)}%</div>
        </div>`).join('');
    }

    // Confusion matrix
    let cmHtml = '';
    if (task==='classification' && cm.matrix && cm.labels) {
      const mat = cm.matrix, labels = cm.labels;
      const maxV = Math.max(...mat.flat(), 1);
      cmHtml = `
        <div class="mls-divider">Confusion Matrix</div>
        <div style="overflow-x:auto">
          <table style="border-collapse:collapse;font-size:.78rem">
            <thead><tr>
              <th style="padding:4px 8px;font-size:.65rem;color:var(--text-muted)">Actual↓ Pred→</th>
              ${labels.map(l=>`<th style="padding:4px 8px;text-align:center;font-size:.65rem;color:var(--text-muted)">${_esc(String(l))}</th>`).join('')}
            </tr></thead>
            <tbody>
              ${mat.map((row,i)=>`<tr>
                <td style="padding:4px 8px;font-weight:600;font-size:.7rem;color:var(--text-muted)">${_esc(String(labels[i]))}</td>
                ${row.map((v,j)=>{
                  const pct=v/maxV, bg=i===j?`rgba(16,185,129,${.15+pct*.7})`:v>0?`rgba(239,68,68,${.1+pct*.5})`:'transparent';
                  return `<td style="text-align:center;background:${bg};font-family:var(--font-mono);font-size:.8rem;padding:5px 10px;border:1px solid var(--border)">${v}</td>`;
                }).join('')}
              </tr>`).join('')}
            </tbody>
          </table>
        </div>
        <div style="font-size:.68rem;color:var(--text-muted);margin-top:4px">Green diagonal = correct. Red off-diagonal = errors.</div>`;
    }

    // ROC curve (FIX 3: read from roc.curves[0])
    const rocCid = 'mls-roc-' + Date.now();
    let rocHtml = '';
    const rocData = roc.curves?.[0] || (roc.fpr ? roc : null);  // FIX 3: support both shapes
    if (task==='classification' && rocData?.fpr && rocData?.tpr) {
      rocHtml = `
        <div class="mls-divider">ROC Curve (AUC = ${rocData.auc?.toFixed(4)||'—'})</div>
        <div style="max-width:360px"><canvas id="${rocCid}" height="280"></canvas></div>`;
    }

    // Learning curve (FIX 1: use train_mean / val_mean)
    const lcCid = 'mls-lc-' + Date.now();
    let lcHtml = '';
    if (lc.train_sizes && lc.train_mean && lc.val_mean) {   // FIX 1
      lcHtml = `
        <div class="mls-divider">Learning Curve</div>
        <div style="max-width:480px"><canvas id="${lcCid}" height="260"></canvas></div>`;
    }

    // Pred vs Actual (FIX 2: use pred_vs_actual, zip parallel arrays)
    const paCid = 'mls-pa-' + Date.now();
    let paHtml = '';
    if (task==='regression' && pa.actual && pa.predicted) {  // FIX 2
      paHtml = `
        <div class="mls-divider">Predicted vs Actual</div>
        <div style="max-width:380px"><canvas id="${paCid}" height="280"></canvas></div>`;
    }

    // Cluster distribution
    let clHtml = '';
    if (task==='clustering' && metrics.cluster_distribution) {
      const total = Object.values(metrics.cluster_distribution).reduce((a,b)=>a+b,0);
      clHtml = '<div class="mls-divider">Cluster Distribution</div>' +
        Object.entries(metrics.cluster_distribution).map(([k,v])=>`
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;font-size:.8rem">
            <div style="width:80px;color:var(--text-muted)">Cluster ${k==='-1'?'(noise)':k}</div>
            <div style="flex:1;height:7px;background:var(--surface-2);border-radius:4px;overflow:hidden">
              <div style="height:100%;width:${(v/total*100).toFixed(1)}%;background:${k==='-1'?'var(--danger)':'linear-gradient(90deg,var(--accent),var(--accent-2))'};border-radius:4px"></div>
            </div>
            <div style="font-family:var(--font-mono);font-size:.7rem;color:var(--text-muted);width:60px;text-align:right">${v} (${(v/total*100).toFixed(1)}%)</div>
          </div>`).join('');
    }

    // Sample predictions
    let predsHtml = '';
    if (preds.length && task!=='clustering') {
      const hdr  = task==='classification'
        ? '<th>Actual</th><th>Predicted</th><th>Result</th>'
        : '<th>Actual</th><th>Predicted</th><th>Abs Error</th>';
      const rows = preds.map(p => task==='classification'
        ? `<tr><td>${_esc(String(p.actual))}</td><td>${_esc(String(p.predicted))}</td><td class="${p.correct?'mls-ok':'mls-err'}">${p.correct?'✓':'✗'}</td></tr>`
        : `<tr><td style="font-family:var(--font-mono)">${p.actual}</td><td style="font-family:var(--font-mono)">${p.predicted}</td><td style="font-family:var(--font-mono)">${p.error}</td></tr>`
      ).join('');
      predsHtml = `
        <div class="mls-divider">Sample Predictions (first 25)</div>
        <div class="table-wrap"><table class="mls-pred-table">
          <thead><tr>${hdr}</tr></thead><tbody>${rows}</tbody>
        </table></div>`;
    }

    // Deploy banner
    const ok = task==='regression'?(metrics.r2_score||0)>=0.7:task==='classification'?(metrics.accuracy||0)>=0.8:(metrics.silhouette_score||0)>=0.3;
    const deployBanner = `
      <div style="background:${ok?'var(--accent-2-dim)':'rgba(245,158,11,.1)'};border:1px solid ${ok?'var(--accent-2)':'var(--warning)'};border-radius:8px;padding:.75rem 1rem;margin-top:1rem;font-size:.83rem;display:flex;align-items:center;gap:10px">
        <span>${ok?'✅':'⚠️'}</span>
        <span style="color:${ok?'var(--accent-2)':'var(--warning)'}">
          <strong>${ok?'Deployment Ready':'Needs Improvement'}</strong> — ${ok?`${_esc(data.model_name||'')} meets the quality threshold.`:`Model ${primary} is below threshold. Consider retraining.`}
          ${data.grade ? ` Grade: <strong>${data.grade}</strong>` : ''}
        </span>
      </div>`;

    // Download link if available
    const dlLink = data.download_url
      ? `<a href="${_esc(data.download_url)}" download style="display:inline-flex;align-items:center;gap:6px;padding:9px 16px;background:var(--surface-2);border:1px solid var(--border);border-radius:8px;color:var(--text-muted);font-size:.82rem;text-decoration:none;font-family:var(--font-body)">⬇ Download Model (.joblib)</a>`
      : '';

    // Assemble
    panel.innerHTML = `
      <div style="background:var(--surface-2);border:1px solid var(--accent);border-radius:10px;padding:.75rem 1rem;margin-bottom:1rem;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px">
        <div style="display:flex;align-items:center;gap:10px">
          <span style="font-size:1.2rem">🤖</span>
          <div>
            <div style="font-weight:700;font-size:.9rem">${_esc(data.model_name||data.model_key)}</div>
            <div style="font-size:.7rem;color:var(--text-muted)">${_esc(data.category||'')} · Train: ${data.training_samples||0} · Test: ${data.test_samples||0} · ${data.n_features||0} features</div>
          </div>
        </div>
        <div style="font-size:1.1rem;font-weight:800;color:${prColor}">${primary}</div>
      </div>

      <div class="mls-divider">Performance Metrics</div>
      <div class="mls-metrics-grid">${mcHtml}</div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:1.25rem">
        <div>
          <div class="mls-divider">Feature Importance</div>
          <div style="background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:1rem">${fiHtml}</div>
        </div>
        <div>${cmHtml}${clHtml}${rocHtml}${lcHtml}${paHtml}</div>
      </div>

      ${predsHtml}
      ${deployBanner}

      <div class="mls-action-row">
        <button class="mls-btn mls-btn-secondary" onclick="MLStudio._tab('train')">← Back</button>
        <button class="mls-btn mls-btn-primary"   onclick="MLStudio._tab('predict')">🔮 Predict</button>
        <button class="mls-btn mls-btn-success"   onclick="MLStudio.generateReport()">📋 Report</button>
        ${dlLink}
      </div>`;

    // Draw charts
    requestAnimationFrame(() => {
      if (rocData?.fpr)  _drawRoc(rocCid, rocData);          // FIX 3
      if (lc.train_mean) _drawLc(lcCid, lc);                 // FIX 1
      if (pa.actual)     _drawPA(paCid, pa.actual, pa.predicted); // FIX 2
    });
  }

  function _mc(label, val, sub, color, isPct=false) {
    const d = val==null ? '—' : isPct ? (val*100).toFixed(1)+'%' : typeof val==='number' ? val.toFixed(4) : val;
    return `<div class="mls-metric">
      <div class="mls-metric-val" style="color:${color}">${d}</div>
      <div class="mls-metric-lbl">${_esc(label)}</div>
      <div class="mls-metric-sub">${_esc(sub)}</div>
    </div>`;
  }

  // ══════════════════════════════════════════════════════════════════════════════
  //  CHARTS
  // ══════════════════════════════════════════════════════════════════════════════

  function _cd() {
    const dark = document.documentElement.getAttribute('data-theme') !== 'light';
    return { text: dark?'#94a3b8':'#374151', grid: dark?'rgba(255,255,255,0.07)':'rgba(0,0,0,0.07)' };
  }

  // FIX 3: rocData is now the curve object directly {fpr, tpr, auc}
  function _drawRoc(cid, rocData) {
    const el = document.getElementById(cid);
    if (!el || !window.Chart) return;
    const c = _cd();
    new Chart(el.getContext('2d'), {
      type: 'line',
      data: {
        labels: rocData.fpr.map(v => v.toFixed(2)),
        datasets: [
          { label: `ROC (AUC=${rocData.auc?.toFixed(3)||'—'})`, data: rocData.tpr, borderColor:'#3b82f6', backgroundColor:'rgba(59,130,246,.1)', fill:true, tension:0.3, pointRadius:0, borderWidth:2 },
          { label:'Random',  data: rocData.fpr, borderColor:'rgba(255,255,255,.3)', borderDash:[5,5], pointRadius:0, borderWidth:1 },
        ],
      },
      options: { responsive:true, plugins:{legend:{labels:{color:c.text,font:{size:10}}}}, scales:{x:{title:{display:true,text:'FPR',color:c.text},ticks:{color:c.text,maxTicksLimit:6},grid:{color:c.grid}},y:{title:{display:true,text:'TPR',color:c.text},ticks:{color:c.text},grid:{color:c.grid}}} },
    });
  }

  // FIX 1: use train_mean / val_mean
  function _drawLc(cid, lc) {
    const el = document.getElementById(cid);
    if (!el || !window.Chart) return;
    const c = _cd();
    new Chart(el.getContext('2d'), {
      type: 'line',
      data: {
        labels: lc.train_sizes,
        datasets: [
          { label:'Train Score', data: lc.train_mean, borderColor:'#10b981', backgroundColor:'rgba(16,185,129,.1)', fill:true, tension:0.3, borderWidth:2, pointRadius:3 },
          { label:'Val Score',   data: lc.val_mean,   borderColor:'#3b82f6', backgroundColor:'rgba(59,130,246,.1)', fill:true, tension:0.3, borderWidth:2, pointRadius:3 },
        ],
      },
      options: { responsive:true, plugins:{legend:{labels:{color:c.text,font:{size:10}}}}, scales:{x:{title:{display:true,text:'Training samples',color:c.text},ticks:{color:c.text},grid:{color:c.grid}},y:{title:{display:true,text:'Score',color:c.text},ticks:{color:c.text},grid:{color:c.grid}}} },
    });
  }

  // FIX 2: accepts parallel arrays actual[] + predicted[]
  function _drawPA(cid, actual, predicted) {
    const el = document.getElementById(cid);
    if (!el || !window.Chart) return;
    const c = _cd();
    const pts = actual.map((a, i) => ({ x: a, y: predicted[i] }));  // FIX 2: zip arrays
    new Chart(el.getContext('2d'), {
      type: 'scatter',
      data: { datasets: [{ label:'Pred vs Actual', data: pts, backgroundColor:'rgba(59,130,246,.5)', pointRadius:4 }] },
      options: { responsive:true, plugins:{legend:{labels:{color:c.text}}}, scales:{x:{title:{display:true,text:'Actual',color:c.text},ticks:{color:c.text},grid:{color:c.grid}},y:{title:{display:true,text:'Predicted',color:c.text},ticks:{color:c.text},grid:{color:c.grid}}} },
    });
  }

  // ══════════════════════════════════════════════════════════════════════════════
  //  AUTO TRAIN TOP-3
  // ══════════════════════════════════════════════════════════════════════════════

  async function autoTrain() {
    const pl = _payload();
    if (!pl) { _toast('No dataset loaded.', 'error'); return; }
    if (_s.taskType !== 'clustering' && !_s.targetCol) { _toast('Select a target column first.', 'error'); return; }

    _showPane('loading'); _setLoad('⚡ Auto-training top-3 models…');
    try {
      const res  = await fetch('/ml/auto', {
        method: 'POST', headers: _hdr(),
        body: JSON.stringify({ ...pl, target_col: _s.targetCol, task_hint: _s.taskType, eda_score: _s.edaScore }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Auto-train failed');

      _s.autoResults  = data.all_results || [];
      _s.trainResult  = data.best_result;
      _s.recs         = data.recommendations?.recommendations || [];
      _s.selectedKey  = data.best_result?.model_key;
      _s.profile      = data.recommendations?.dataset_profile;

      if (data.best_result?.model_b64) {
        _s.savedModel = {
          model_b64: data.best_result.model_b64, scaler_b64: data.best_result.scaler_b64,
          le_b64: data.best_result.le_b64||'', feature_names: data.best_result.feature_names||[],
        };
      }

      _renderResultsShell(data.recommendations || {});
      _showPane('results');
      _renderResults(data.best_result);
      _renderCompare(_s.autoResults, data.best_result);
      _tab('compare'); _crumb(3);
      _toast(`✓ Best: ${data.best_result?.model_name}`, 'success');
      _buildPredictForm();

    } catch(err) {
      _showPane('configure');
      _toast('Auto-train error: ' + err.message, 'error');
    }
  }

  // ── Compare table ─────────────────────────────────────────────────────────

  function _renderCompare(results, best) {
    const panel = _el('mls-compare-panel');
    if (!panel || !results.length) return;
    const task = best?.task_type || 'classification';
    const _key = r => {
      const m = r.metrics || {};
      return task==='regression' ? m.r2_score??-999 : task==='classification' ? m.accuracy??0 : m.silhouette_score??0;
    };
    const kl     = task==='regression' ? 'R² Score' : task==='classification' ? 'Accuracy' : 'Silhouette';
    const sorted = [...results].sort((a,b) => _key(b)-_key(a));

    const rows = sorted.map((r,i) => {
      const m = r.metrics||{}, isBest = r.model_key===best?.model_key;
      const mv  = _key(r);
      const disp = mv==null ? '—' : task==='regression' ? mv.toFixed(4) : (mv*100).toFixed(1)+'%';
      let extra = '';
      if (task==='classification') extra = `<td>${m.f1_score!=null?(m.f1_score*100).toFixed(1)+'%':'—'}</td><td>${m.roc_auc?.toFixed(4)||'—'}</td>`;
      else if (task==='regression') extra = `<td style="font-family:var(--font-mono)">${m.rmse?.toFixed(4)||'—'}</td><td style="font-family:var(--font-mono)">${m.mae?.toFixed(4)||'—'}</td>`;
      return `<tr class="${isBest?'mls-compare-best':''}">
        <td>${i+1}</td><td>${_esc(r.model_name||r.model_key)}</td><td>${_esc(r.category||'—')}</td>
        <td style="font-family:var(--font-mono);font-weight:${isBest?700:400}">${disp}</td>
        ${extra}
        <td style="font-family:var(--font-mono)">${r.cv_score?.toFixed(4)||'—'}</td>
        <td>${isBest?'🏆':''}</td>
        <td>
          <button class="mls-btn mls-btn-sm mls-btn-secondary" onclick="MLStudio._loadResult('${_esc(r.model_key)}')">View</button>
          <button class="mls-btn mls-btn-sm mls-btn-primary" style="margin-left:4px" onclick="MLStudio._useBest('${_esc(r.model_key)}')">Use</button>
        </td>
      </tr>`;
    }).join('');

    let extraHdrs = '';
    if (task==='classification') extraHdrs = '<th>F1</th><th>ROC AUC</th>';
    else if (task==='regression') extraHdrs = '<th>RMSE</th><th>MAE</th>';

    const mv = _key(best), md = mv==null?'—':task==='regression'?mv.toFixed(4):(mv*100).toFixed(1)+'%';

    panel.innerHTML = `
      <div class="mls-best-banner"><span>🏆</span><span>Best: <strong>${_esc(best?.model_name||'—')}</strong> · ${kl}: <strong>${md}</strong></span></div>
      <div class="table-wrap">
        <table class="mls-compare-table">
          <thead><tr><th>#</th><th>Model</th><th>Category</th><th>${kl}</th>${extraHdrs}<th>CV Score</th><th></th><th>Actions</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="mls-action-row">
        <button class="mls-btn mls-btn-primary" onclick="MLStudio._tab('result')">View Best Result</button>
        <button class="mls-btn mls-btn-success" onclick="MLStudio.generateReport()">📋 Report</button>
      </div>`;
  }

  function _loadResult(key) {
    const r = _s.autoResults.find(x => x.model_key===key);
    if (!r) return;
    _s.trainResult = r; _renderResults(r); _tab('result');
  }

  function _useBest(key) {
    const r = _s.autoResults.find(x => x.model_key===key);
    if (!r) return;
    _s.trainResult = r; _s.selectedKey = key;
    if (r.model_b64) _s.savedModel = { model_b64:r.model_b64, scaler_b64:r.scaler_b64, le_b64:r.le_b64||'', feature_names:r.feature_names||[] };
    _renderResults(r); _buildPredictForm(); _tab('result');
  }

  // ══════════════════════════════════════════════════════════════════════════════
  //  LIVE PREDICTION
  // ══════════════════════════════════════════════════════════════════════════════

  function _buildPredictForm() {
    const panel = _el('mls-predict-panel');
    if (!panel) return;
    if (!_s.savedModel?.feature_names?.length) {
      panel.innerHTML = '<div class="empty-state" style="padding:2rem"><div class="empty-icon">🔮</div><p>Train a model first.</p></div>';
      return;
    }
    const features = _s.savedModel.feature_names;
    panel.innerHTML = `
      <div class="mls-card">
        <div class="mls-card-title">🔮 Live Prediction</div>
        <div style="font-size:.8rem;color:var(--text-muted);margin-bottom:1rem">
          Model: <strong style="color:var(--text-secondary)">${_esc(_s.trainResult?.model_name||'—')}</strong> · ${features.length} features
        </div>
        <div class="mls-hp-grid">
          ${features.map(f=>`<div><label class="mls-lbl">${_esc(f)}</label>
            <input class="mls-input" id="mls-pred-${_esc(f)}" type="text" placeholder="Enter value…"></div>`).join('')}
        </div>
        <div class="mls-action-row">
          <button class="mls-btn mls-btn-primary" onclick="MLStudio.predict()">▶ Predict</button>
          <button class="mls-btn mls-btn-secondary" onclick="MLStudio._clearPredForm()">Clear</button>
        </div>
        <div id="mls-pred-result" style="margin-top:1rem"></div>
      </div>`;
  }

  async function predict() {
    if (!_s.savedModel) { _toast('No trained model.', 'error'); return; }
    const features = _s.savedModel.feature_names;
    const row = {};
    for (const f of features) {
      const el = document.getElementById(`mls-pred-${f}`);
      if (!el) { _toast(`Missing field: ${f}`, 'error'); return; }
      const v = el.value.trim();
      row[f] = isNaN(+v) ? v : +v;
    }
    const resEl = _el('mls-pred-result');
    if (resEl) resEl.innerHTML = '<div style="color:var(--text-muted);font-size:.83rem">⏳ Predicting…</div>';

    try {
      const res  = await fetch('/ml/predict', {
        method: 'POST', headers: _hdr(),
        body: JSON.stringify({ ..._s.savedModel, rows: [row] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Prediction failed');

      const pred  = data.predictions?.[0];
      const probs = data.probabilities?.[0];

      let probHtml = '';
      if (probs) {
        probHtml = '<div style="margin-top:.5rem;font-size:.75rem;color:var(--text-muted)">' +
          Object.entries(probs).map(([cls, p]) => `
            <div style="display:flex;align-items:center;gap:8px;margin-bottom:3px">
              <span style="width:60px">${_esc(cls)}</span>
              <div style="flex:1;height:5px;background:var(--surface-2);border-radius:3px;overflow:hidden">
                <div style="height:100%;width:${(p*100).toFixed(1)}%;background:var(--accent);border-radius:3px"></div>
              </div>
              <span style="font-family:var(--font-mono)">${(p*100).toFixed(1)}%</span>
            </div>`).join('') + '</div>';
      }

      if (resEl) resEl.innerHTML = `
        <div style="background:var(--accent-dim);border:1px solid var(--accent);border-radius:8px;padding:.85rem 1rem">
          <div style="font-size:.7rem;color:var(--text-muted);margin-bottom:4px">PREDICTION</div>
          <div style="font-size:1.4rem;font-weight:800;color:var(--accent)">${_esc(String(pred))}</div>
          ${probHtml}
        </div>`;
      _toast('Prediction complete', 'success');

    } catch(err) {
      if (resEl) resEl.innerHTML = `<div style="color:var(--danger);font-size:.83rem">Error: ${_esc(err.message)}</div>`;
      _toast('Prediction error: ' + err.message, 'error');
    }
  }

  function _clearPredForm() {
    (_s.savedModel?.feature_names || []).forEach(f => { const el = _el(`mls-pred-${f}`); if(el) el.value=''; });
    const r = _el('mls-pred-result'); if(r) r.innerHTML='';
  }

  // ══════════════════════════════════════════════════════════════════════════════
  //  TRAINING HISTORY (FIX 6)
  // ══════════════════════════════════════════════════════════════════════════════

  async function _loadHistory() {
    const panel = _el('mls-history-panel');
    if (!panel) return;
    panel.innerHTML = `<div class="empty-state" style="padding:2rem"><div class="mls-ring"></div><p>Loading history…</p></div>`;
    try {
      const res  = await fetch('/ml/history?limit=30', { headers: _hdr() });
      const data = await res.json();
      if (!res.ok || !data.history?.length) {
        panel.innerHTML = '<div class="empty-state" style="padding:2rem"><div class="empty-icon">📋</div><p>No training history yet. Train a model to see it here.</p></div>';
        return;
      }
      const rows = data.history.map(r => {
        const date = r.trained_at ? new Date(r.trained_at).toLocaleString('en-IN') : '—';
        const met  = r.primary_metric != null
          ? (r.task_type==='regression' ? `R²=${r.primary_metric.toFixed(4)}` : `Acc=${(r.primary_metric*100).toFixed(1)}%`)
          : '—';
        return `<tr>
          <td>${_esc(r.model_name||r.model_key)}</td>
          <td><span class="mls-rec-cat ${r.category==='Deep Learning'?'dl':'ml'}">${_esc(r.category)}</span></td>
          <td>${_esc(r.task_type)}</td>
          <td style="font-family:var(--font-mono)">${met}</td>
          <td style="font-family:var(--font-mono)">${r.cv_score?.toFixed(4)||'—'}</td>
          <td>${r.deploy_ready?'✅':'—'}</td>
          <td style="font-size:.7rem;color:var(--text-muted)">${date}</td>
        </tr>`;
      }).join('');

      panel.innerHTML = `
        <div class="table-wrap">
          <table class="mls-compare-table">
            <thead><tr><th>Model</th><th>Category</th><th>Task</th><th>Primary Metric</th><th>CV Score</th><th>Deploy</th><th>Trained At</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>`;
    } catch(err) {
      panel.innerHTML = `<div class="empty-state"><p>Could not load history: ${_esc(err.message)}</p></div>`;
    }
  }

  // ══════════════════════════════════════════════════════════════════════════════
  //  REPORT GENERATION (FIX 5)
  // ══════════════════════════════════════════════════════════════════════════════

  async function generateReport() {
    if (!_s.trainResult) { _toast('Train a model first.', 'error'); return; }
    _toast('Generating report…', 'info');
    try {
      const res  = await fetch('/ml/report', {
        method: 'POST', headers: _hdr(),
        body: JSON.stringify({ train_result: _s.trainResult, dataset_profile: _s.profile||{} }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Report failed');
      _downloadReport(data.report);
      _toast('Report downloaded', 'success');
    } catch(err) {
      _toast('Report error: ' + err.message, 'error');
    }
  }

  function _downloadReport(rpt) {
    if (!rpt) return;
    const m  = rpt.metrics || {};
    const fi = rpt.all_features || [];
    const dark = document.documentElement.getAttribute('data-theme') !== 'light';
    const bg   = dark ? '#060a0f' : '#f8fafc';
    const fg   = dark ? '#e2e8f0' : '#0f172a';
    const surf = dark ? '#0d1520' : '#ffffff';
    const bdr  = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
    const gradeColor = rpt.grade==='Excellent'?'#10b981':rpt.grade==='Good'?'#3b82f6':rpt.grade==='Fair'?'#f59e0b':'#ef4444';

    const metricRows = Object.entries(m).map(([k,v])=>`
      <tr><td style="padding:8px 12px;border-bottom:1px solid ${bdr};color:#64748b;font-size:.83rem">${k}</td>
          <td style="padding:8px 12px;border-bottom:1px solid ${bdr};font-family:monospace;font-weight:600">${typeof v==='number'?(v<1?v.toFixed(4):v.toFixed(2)):v}</td></tr>`).join('');

    const fiRows = fi.map(f=>`
      <tr><td style="padding:8px 12px;border-bottom:1px solid ${bdr};font-size:.83rem">${_esc(f.feature)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid ${bdr};font-family:monospace">${(f.importance*100).toFixed(2)}%</td>
          <td style="padding:8px 12px;border-bottom:1px solid ${bdr}">
            <div style="height:6px;background:${bdr};border-radius:3px;overflow:hidden;min-width:80px">
              <div style="height:100%;width:${Math.min(f.importance/(fi[0]?.importance||1)*100,100).toFixed(1)}%;background:#3b82f6;border-radius:3px"></div>
            </div></td></tr>`).join('');

    const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>ML Report — ${_esc(rpt.model_name||'')}</title>
<style>*{box-sizing:border-box;margin:0;padding:0}body{font-family:'Segoe UI',system-ui,sans-serif;background:${bg};color:${fg};padding:2rem;line-height:1.6}
.card{background:${surf};border:1px solid ${bdr};border-radius:12px;padding:1.5rem;margin-bottom:1.5rem}
.hdr{background:linear-gradient(135deg,#1e3a5f,#0f2340);color:#fff;border-radius:12px;padding:2rem;margin-bottom:1.5rem}
.hdr h1{font-size:1.5rem;font-weight:700;margin-bottom:.25rem}.hdr p{opacity:.75;font-size:.85rem}
table{width:100%;border-collapse:collapse}th{background:${dark?'#111d2e':'#f1f5f9'};padding:8px 12px;text-align:left;font-size:.75rem;text-transform:uppercase;letter-spacing:.05em;color:#64748b;border-bottom:1px solid ${bdr}}
.ready{background:${rpt.deploy_ready?'rgba(16,185,129,.1)':'rgba(245,158,11,.1)'};border:1px solid ${rpt.deploy_ready?'#10b981':'#f59e0b'};border-radius:8px;padding:1rem;font-size:.88rem;color:${rpt.deploy_ready?'#10b981':'#f59e0b'}}
</style></head><body>
<div class="hdr">
  <div style="display:flex;justify-content:space-between;align-items:flex-start;flex-wrap:wrap;gap:1rem">
    <div><h1>🤖 ML Studio Report</h1><p>Generated: ${new Date().toLocaleString()}</p></div>
    <div style="text-align:right"><div style="font-size:2.5rem;font-weight:900;color:${gradeColor}">${_esc(rpt.grade||'—')}</div><div style="opacity:.75;font-size:.8rem">Grade</div></div>
  </div>
</div>
<div class="card"><h2 style="font-size:1rem;font-weight:700;margin-bottom:.75rem">Model Summary</h2>
<table><tbody>
  <tr><td style="padding:8px 12px;border-bottom:1px solid ${bdr};color:#64748b">Model</td><td style="padding:8px 12px;border-bottom:1px solid ${bdr};font-weight:600">${_esc(rpt.model_name||'')}</td></tr>
  <tr><td style="padding:8px 12px;border-bottom:1px solid ${bdr};color:#64748b">Task</td><td style="padding:8px 12px;border-bottom:1px solid ${bdr}">${_esc(rpt.task_type||'')}</td></tr>
  <tr><td style="padding:8px 12px;border-bottom:1px solid ${bdr};color:#64748b">Category</td><td style="padding:8px 12px;border-bottom:1px solid ${bdr}">${_esc(rpt.category||'')}</td></tr>
  <tr><td style="padding:8px 12px;border-bottom:1px solid ${bdr};color:#64748b">Train samples</td><td style="padding:8px 12px;border-bottom:1px solid ${bdr};font-family:monospace">${rpt.split?.training_samples||0}</td></tr>
  <tr><td style="padding:8px 12px;border-bottom:1px solid ${bdr};color:#64748b">Test samples</td><td style="padding:8px 12px;border-bottom:1px solid ${bdr};font-family:monospace">${rpt.split?.test_samples||0}</td></tr>
  <tr><td style="padding:8px 12px;border-bottom:1px solid ${bdr};color:#64748b">Features</td><td style="padding:8px 12px;border-bottom:1px solid ${bdr};font-family:monospace">${rpt.n_features||0}</td></tr>
  <tr><td style="padding:8px 12px;border-bottom:1px solid ${bdr};color:#64748b">EDA Accuracy</td><td style="padding:8px 12px;border-bottom:1px solid ${bdr};font-family:monospace">${rpt.eda_score!=null?rpt.eda_score+'%':'—'}</td></tr>
  <tr><td style="padding:8px 12px;color:#64748b">CV Score</td><td style="padding:8px 12px;font-family:monospace">${rpt.cv_score!=null?rpt.cv_score+'±'+rpt.cv_std:'—'}</td></tr>
</tbody></table></div>
<div class="card"><h2 style="font-size:1rem;font-weight:700;margin-bottom:.75rem">Metrics</h2>
<table><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody>${metricRows}</tbody></table></div>
${fi.length?`<div class="card"><h2 style="font-size:1rem;font-weight:700;margin-bottom:.75rem">Feature Importance</h2>
<table><thead><tr><th>Feature</th><th>Importance</th><th>Bar</th></tr></thead><tbody>${fiRows}</tbody></table></div>`:''}
<div class="ready">${rpt.deploy_ready?'✅':'⚠️'} <strong>${rpt.deploy_ready?'Deployment Ready':'Needs Improvement'}</strong><br>${_esc(rpt.summary||'')}</div>
<div style="text-align:center;margin-top:1.5rem;font-size:.72rem;color:#64748b">Kore_data-ex ML Studio · ${new Date().toLocaleDateString()}</div>
</body></html>`;

    const blob = new Blob([html], {type:'text/html'});
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = `ml_report_${rpt.model_key||'model'}_${Date.now()}.html`;
    a.click(); URL.revokeObjectURL(url);
  }

  // ══════════════════════════════════════════════════════════════════════════════
  //  RESET
  // ══════════════════════════════════════════════════════════════════════════════

  function reset() {
    _s = { recs:[], trainResult:null, autoResults:[], taskType:'classification', targetCol:null, selectedKey:null, hp:{}, testSize:0.2, stratify:true, edaScore:null, profile:null, savedModel:null, activeTab:'recs' };
    init();
  }

  // ══════════════════════════════════════════════════════════════════════════════
  //  SHELL HTML
  // ══════════════════════════════════════════════════════════════════════════════

  function _shell() { return `
<div class="mls-head">
  <div>
    <div class="mls-title">🤖 ML Studio</div>
    <div class="mls-sub">AI-powered model recommendation · training · evaluation · deployment</div>
  </div>
  <button class="mls-btn mls-btn-secondary" onclick="MLStudio.reset()">↺ Reset</button>
</div>

<div class="mls-crumbs">
  <div class="mls-crumb active" id="mls-c1">① Configure</div><span class="mls-csep">→</span>
  <div class="mls-crumb" id="mls-c2">② Recommendations</div><span class="mls-csep">→</span>
  <div class="mls-crumb" id="mls-c3">③ Train &amp; Evaluate</div><span class="mls-csep">→</span>
  <div class="mls-crumb" id="mls-c4">④ Deploy &amp; Predict</div>
</div>

<div id="mls-no-data" style="display:none">
  <div class="empty-state">
    <div class="empty-icon">📊</div>
    <p>No dataset loaded. Upload a file in <strong>Upload Dataset</strong> first.</p>
    <button class="mls-btn mls-btn-primary" onclick="if(window.showSection)showSection('upload')">⬆ Upload Dataset</button>
  </div>
</div>

<div id="mls-configure" style="display:none">
  <div class="mls-card">
    <div class="mls-card-title">⚙ Step 1 — Configure ML Task</div>
    <div id="mls-eda-badge" style="font-size:.82rem;margin-bottom:1rem;padding:.6rem .85rem;background:var(--surface-2);border-radius:6px;border:1px solid var(--border)"></div>
    <div class="mls-field">
      <label class="mls-lbl">Task Type</label>
      <div class="mls-task-grid">
        <button class="mls-task-btn sel" data-task="classification" onclick="MLStudio._task('classification')">🎯 Classification<br><span style="font-weight:400;font-size:.68rem;color:var(--text-muted)">Predict categories</span></button>
        <button class="mls-task-btn" data-task="regression" onclick="MLStudio._task('regression')">📈 Regression<br><span style="font-weight:400;font-size:.68rem;color:var(--text-muted)">Predict numbers</span></button>
        <button class="mls-task-btn" data-task="clustering" onclick="MLStudio._task('clustering')">⭕ Clustering<br><span style="font-weight:400;font-size:.68rem;color:var(--text-muted)">Find groups</span></button>
      </div>
    </div>
    <div class="mls-field" id="mls-target-field">
      <label class="mls-lbl">Target Column <span style="color:var(--danger)">*</span></label>
      <select class="mls-select" id="mls-target-sel" onchange="MLStudio._onTarget(this.value)">
        <option value="">— Select target column —</option>
      </select>
    </div>
    <div class="mls-action-row">
      <button class="mls-btn mls-btn-primary" onclick="MLStudio.getRecommendations()">🔍 Get AI Recommendations</button>
      <button class="mls-btn mls-btn-warn"    onclick="MLStudio.autoTrain()">⚡ Auto Train Best Model</button>
    </div>
  </div>
</div>

<div id="mls-loading" style="display:none">
  <div class="mls-spinner"><div class="mls-ring"></div><div id="mls-load-txt">Processing…</div></div>
</div>

<div id="mls-results" style="display:none">
  <div class="mls-explain" id="mls-explain"></div>
  <div id="mls-eda-result-badge" style="display:none;font-size:.8rem;margin-bottom:.75rem;padding:.5rem .85rem;background:var(--surface-2);border-radius:6px;border:1px solid var(--border)"></div>
  <div class="mls-profile-row" id="mls-profile-row"></div>

  <div class="mls-tabs">
    <button class="mls-tab-btn active" id="mls-tb-recs"    onclick="MLStudio._tab('recs')">📋 Recommendations</button>
    <button class="mls-tab-btn"        id="mls-tb-train"   onclick="MLStudio._tab('train')">⚙ Configure</button>
    <button class="mls-tab-btn"        id="mls-tb-result"  onclick="MLStudio._tab('result')">📊 Results</button>
    <button class="mls-tab-btn"        id="mls-tb-compare" onclick="MLStudio._tab('compare')">🏆 Compare</button>
    <button class="mls-tab-btn"        id="mls-tb-predict" onclick="MLStudio._tab('predict')">🔮 Predict</button>
    <button class="mls-tab-btn"        id="mls-tb-history" onclick="MLStudio._tab('history');MLStudio._loadHistory()">📋 History</button>
  </div>

  <div id="mls-t-recs">
    <div class="mls-divider">AI Rankings — EDA-accuracy-aware · hover to select</div>
    <div class="mls-rec-grid" id="mls-rec-grid"></div>
    <div class="mls-action-row">
      <button class="mls-btn mls-btn-secondary" onclick="MLStudio._tab('train')">→ Configure &amp; Train</button>
      <button class="mls-btn mls-btn-warn" onclick="MLStudio.autoTrain()">⚡ Auto Train Top-3</button>
    </div>
  </div>

  <div id="mls-t-train" style="display:none">
    <div class="mls-card">
      <div class="mls-card-title">🔧 Model Configuration</div>
      <div class="mls-field">
        <label class="mls-lbl">Selected Model</label>
        <select class="mls-select" id="mls-model-sel" onchange="MLStudio._onModel(this.value)"></select>
      </div>
      <div id="mls-model-info" style="background:var(--surface-2);border:1px solid var(--border);border-radius:8px;padding:.85rem 1rem;margin-bottom:1rem;font-size:.8rem;color:var(--text-secondary)"></div>
      <div class="mls-divider">Dataset Split</div>
      <div class="mls-hp-grid" style="margin-bottom:1rem">
        <div>
          <label class="mls-lbl">Test Set Size</label>
          <select class="mls-select" id="mls-test-size">
            <option value="0.1">10% test / 90% train</option>
            <option value="0.2" selected>20% test / 80% train (recommended)</option>
            <option value="0.25">25% test / 75% train</option>
            <option value="0.3">30% test / 70% train</option>
          </select>
        </div>
        <div style="display:flex;align-items:center;gap:8px;padding-top:22px">
          <input type="checkbox" id="mls-stratify" checked style="width:16px;height:16px;cursor:pointer">
          <label for="mls-stratify" class="mls-lbl" style="margin-bottom:0;cursor:pointer">Stratified split (keeps class ratios)</label>
        </div>
      </div>
      <div class="mls-divider">Hyperparameters</div>
      <div class="mls-hp-grid" id="mls-hp-grid">
        <div style="color:var(--text-muted);font-size:.8rem;grid-column:span 2">Select a model above.</div>
      </div>
      <div class="mls-action-row">
        <button class="mls-btn mls-btn-primary" id="mls-train-btn" onclick="MLStudio.train()">▶ Train Model</button>
        <button class="mls-btn mls-btn-warn"    onclick="MLStudio.autoTrain()">⚡ Auto Top-3</button>
        <button class="mls-btn mls-btn-secondary" onclick="MLStudio._tab('recs')">← Back</button>
      </div>
    </div>
  </div>

  <div id="mls-t-result" style="display:none">
    <div id="mls-result-panel">
      <div class="empty-state" style="padding:2rem"><div class="empty-icon">📊</div><p>Train a model to see results.</p></div>
    </div>
  </div>

  <div id="mls-t-compare" style="display:none">
    <div id="mls-compare-panel">
      <div class="empty-state" style="padding:2rem"><div class="empty-icon">🏆</div><p>Run <strong>Auto Train Top-3</strong> to compare models.</p></div>
    </div>
  </div>

  <div id="mls-t-predict" style="display:none">
    <div id="mls-predict-panel">
      <div class="empty-state" style="padding:2rem"><div class="empty-icon">🔮</div><p>Train a model first.</p></div>
    </div>
  </div>

  <div id="mls-t-history" style="display:none">
    <div class="mls-card" style="margin-bottom:0">
      <div class="mls-card-title">📋 Training History (last 30 runs from DB)</div>
      <div id="mls-history-panel"><div class="empty-state" style="padding:2rem"><div class="empty-icon">📋</div><p>Loading…</p></div></div>
    </div>
  </div>

</div>
`; }

  // ── Styles ──────────────────────────────────────────────────────────────────

  function _injectStyles() {
    if (document.getElementById('mls-styles')) return;
    const s = document.createElement('style');
    s.id = 'mls-styles';
    s.textContent = `
.mls-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;margin-bottom:1.5rem}
.mls-title{font-family:var(--font-display);font-size:1.3rem;font-weight:800;letter-spacing:-.03em;background:linear-gradient(120deg,#3b82f6,#10b981);-webkit-background-clip:text;-webkit-text-fill-color:transparent;background-clip:text}
.mls-sub{font-size:.8rem;color:var(--text-muted);margin-top:2px}
.mls-crumbs{display:flex;align-items:center;gap:.5rem;font-size:.72rem;color:var(--text-muted);margin-bottom:1.5rem;flex-wrap:wrap}
.mls-crumb{padding:4px 12px;border-radius:20px;border:1px solid var(--border);transition:all .2s}
.mls-crumb.active{background:var(--accent-dim);border-color:var(--accent);color:var(--accent);font-weight:600}
.mls-crumb.done{background:var(--accent-2-dim);border-color:var(--accent-2);color:var(--accent-2)}
.mls-csep{color:var(--border-strong)}
.mls-card{background:var(--surface);border:1px solid var(--border);border-radius:14px;padding:1.5rem;margin-bottom:1.25rem}
.mls-card-title{font-size:.7rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.07em;margin-bottom:1rem}
.mls-field{margin-bottom:1rem}
.mls-lbl{display:block;font-size:.73rem;font-weight:600;color:var(--text-muted);margin-bottom:5px;letter-spacing:.03em}
.mls-select,.mls-input{width:100%;padding:9px 12px;background:var(--surface-2);border:1px solid var(--border);border-radius:8px;color:var(--text);font-family:var(--font-body);font-size:.875rem;outline:none;transition:border-color .2s}
.mls-select:focus,.mls-input:focus{border-color:var(--accent)}
.mls-task-grid{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px}
.mls-task-btn{padding:10px 6px;border:1px solid var(--border);background:var(--surface-2);border-radius:8px;color:var(--text-muted);font-size:.76rem;font-weight:600;font-family:var(--font-body);cursor:pointer;text-align:center;transition:all .2s;line-height:1.4}
.mls-task-btn.sel{background:var(--accent-dim);border-color:var(--accent);color:var(--accent)}
.mls-rec-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:1rem;margin-bottom:1.25rem}
.mls-rec-card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:1.1rem;cursor:pointer;transition:all .2s;position:relative;overflow:hidden}
.mls-rec-card:hover{border-color:var(--accent);transform:translateY(-2px);box-shadow:0 6px 20px rgba(59,130,246,.12)}
.mls-rec-card.sel{border-color:var(--accent);background:var(--accent-dim)}
.mls-rec-card.top::before{content:'⭐ TOP';position:absolute;top:0;right:0;background:linear-gradient(135deg,#f59e0b,#ef4444);color:#fff;font-size:.6rem;font-weight:800;padding:3px 10px;border-radius:0 10px 0 10px}
.mls-rec-hdr{display:flex;align-items:flex-start;gap:10px;margin-bottom:.6rem}
.mls-rec-icon{font-size:1.4rem;flex-shrink:0}
.mls-rec-name{font-weight:700;font-size:.88rem;margin-bottom:2px}
.mls-rec-cat{font-size:.68rem;font-weight:600;padding:2px 7px;border-radius:4px;display:inline-block}
.mls-rec-cat.ml{background:rgba(59,130,246,.15);color:var(--accent)}
.mls-rec-cat.dl{background:rgba(139,92,246,.15);color:#a78bfa}
.mls-sbar{height:5px;border-radius:3px;background:var(--surface-2);overflow:hidden;margin:.6rem 0}
.mls-sfill{height:100%;border-radius:3px;background:linear-gradient(90deg,var(--accent),var(--accent-2));transition:width .6s ease}
.mls-rec-desc{font-size:.76rem;color:var(--text-muted);line-height:1.5;margin-bottom:.4rem}
.mls-chips{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:.5rem}
.mls-chip{font-size:.63rem;font-weight:600;padding:2px 7px;border-radius:10px;background:var(--surface-2);border:1px solid var(--border);color:var(--text-muted)}
.mls-chip.r{color:var(--accent-2);border-color:rgba(16,185,129,.3);background:rgba(16,185,129,.06)}
.mls-chip.w{color:var(--warning);border-color:rgba(245,158,11,.3);background:rgba(245,158,11,.06)}
.mls-chip-p{font-size:.7rem;font-weight:600;padding:4px 12px;border-radius:20px;border:1px solid var(--border);background:var(--surface-2);color:var(--text-secondary);display:flex;align-items:center;gap:4px}
.mls-metrics-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:1rem;margin-bottom:1.25rem}
.mls-metric{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:1rem;text-align:center}
.mls-metric-val{font-family:var(--font-mono);font-size:1.35rem;font-weight:700;margin-bottom:2px}
.mls-metric-lbl{font-size:.68rem;color:var(--text-muted);text-transform:uppercase;letter-spacing:.05em}
.mls-metric-sub{font-size:.65rem;color:var(--text-dim);margin-top:2px}
.mls-fi-row{display:flex;align-items:center;gap:10px;padding:5px 0;border-bottom:1px solid var(--border);font-size:.78rem}
.mls-fi-row:last-child{border-bottom:none}
.mls-fi-name{width:130px;flex-shrink:0;color:var(--text-secondary);font-family:var(--font-mono);font-size:.72rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mls-fi-bar-w{flex:1;height:8px;background:var(--surface-2);border-radius:4px;overflow:hidden}
.mls-fi-bar{height:100%;background:linear-gradient(90deg,var(--accent),var(--accent-2));border-radius:4px;transition:width .5s ease}
.mls-fi-val{width:48px;text-align:right;font-family:var(--font-mono);font-size:.68rem;color:var(--text-muted);flex-shrink:0}
.mls-pred-table{width:100%;border-collapse:collapse;font-size:.8rem}
.mls-pred-table th{background:var(--surface-2);padding:8px 12px;text-align:left;font-size:.68rem;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);border-bottom:1px solid var(--border)}
.mls-pred-table td{padding:7px 12px;border-bottom:1px solid var(--border);color:var(--text-secondary)}
.mls-pred-table tr:hover td{background:var(--surface-2)}
.mls-ok{color:var(--accent-2);font-weight:600}
.mls-err{color:var(--danger);font-weight:600}
.mls-compare-table{width:100%;border-collapse:collapse;font-size:.8rem}
.mls-compare-table th{background:var(--surface-2);padding:9px 14px;text-align:left;font-size:.7rem;text-transform:uppercase;letter-spacing:.05em;color:var(--text-muted);border-bottom:1px solid var(--border)}
.mls-compare-table td{padding:9px 14px;border-bottom:1px solid var(--border)}
.mls-compare-best td{background:var(--accent-dim)!important;font-weight:700}
.mls-hp-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.mls-explain{background:var(--surface-2);border-left:3px solid var(--accent);border-radius:0 8px 8px 0;padding:1rem 1.25rem;font-size:.82rem;color:var(--text-secondary);line-height:1.7;margin-bottom:1.25rem}
.mls-profile-row{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:1.25rem}
.mls-spinner{display:flex;flex-direction:column;align-items:center;justify-content:center;padding:5rem;gap:1rem;color:var(--text-muted);font-size:.88rem;text-align:center}
.mls-ring{width:48px;height:48px;border-radius:50%;border:3px solid var(--border);border-top-color:var(--accent);animation:mlsSpin .8s linear infinite;flex-shrink:0}
@keyframes mlsSpin{to{transform:rotate(360deg)}}
.mls-tabs{display:flex;gap:6px;margin-bottom:1rem;flex-wrap:wrap}
.mls-tab-btn{display:inline-flex;align-items:center;gap:5px;padding:7px 12px;border-radius:8px;font-family:var(--font-body);font-size:.78rem;font-weight:600;cursor:pointer;border:1px solid var(--border);background:var(--surface-2);color:var(--text-muted);transition:all .2s}
.mls-tab-btn:hover{color:var(--text);border-color:var(--border-strong)}
.mls-tab-btn.active{background:var(--accent);border-color:var(--accent);color:#fff}
.mls-btn{display:inline-flex;align-items:center;gap:6px;padding:9px 16px;border-radius:8px;font-family:var(--font-body);font-size:.82rem;font-weight:600;cursor:pointer;border:none;transition:all .2s}
.mls-btn-sm{padding:5px 10px;font-size:.74rem}
.mls-btn-primary{background:var(--accent);color:#fff}
.mls-btn-primary:hover{background:#2563eb;transform:translateY(-1px)}
.mls-btn-secondary{background:var(--surface-2);border:1px solid var(--border);color:var(--text-muted)}
.mls-btn-secondary:hover{color:var(--text);border-color:var(--border-strong)}
.mls-btn-success{background:var(--accent-2);color:#fff}
.mls-btn-success:hover{background:#059669}
.mls-btn-warn{background:rgba(245,158,11,.15);color:var(--warning);border:1px solid rgba(245,158,11,.3)}
.mls-btn:disabled{opacity:.5;cursor:not-allowed;transform:none!important}
.mls-action-row{display:flex;gap:10px;flex-wrap:wrap;padding-top:1rem;border-top:1px solid var(--border);margin-top:.5rem}
.mls-divider{font-size:.68rem;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.07em;display:flex;align-items:center;gap:10px;margin:1.25rem 0 .75rem}
.mls-divider::after{content:'';flex:1;height:1px;background:var(--border)}
.mls-best-banner{background:var(--accent-dim);border:1px solid var(--accent);border-radius:10px;padding:.75rem 1rem;margin-bottom:1rem;font-size:.82rem;color:var(--accent);display:flex;align-items:center;gap:10px}
.mls-train-progress{display:flex;flex-direction:column;align-items:center;padding:3rem;gap:1rem;color:var(--text-muted);text-align:center}
@media(max-width:640px){
  .mls-metrics-grid{grid-template-columns:1fr 1fr}
  .mls-rec-grid{grid-template-columns:1fr}
  .mls-hp-grid{grid-template-columns:1fr}
  .mls-task-grid{grid-template-columns:1fr}
}`;
    document.head.appendChild(s);
  }

  // ── Public API ──────────────────────────────────────────────────────────────
  return {
    init, reset,
    getRecommendations, train, autoTrain, predict,
    generateReport,
    _loadHistory,
    _task, _onTarget, _onModel, _pickModel, _pickAndTrain, _setHp,
    _tab, _loadResult, _useBest, _buildPredictForm, _clearPredForm,
  };

})();

window.MLStudio = MLStudio;
