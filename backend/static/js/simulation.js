/**
 * simulation.js — Kore_data-ex Simulation Module  v6.1
 *
 * Changes vs v6.0:
 *   · Live EDA Accuracy progress bar inside the simulation panel
 *   · Each step shows which accuracy dimension it evaluates
 *   · accuracy_progress from SSE drives a smooth animated counter
 *   · Local fallback also animates accuracy from step contributions
 *
 * DOM elements expected (in home.html):
 *   #sim-panel           — the slide-up panel container
 *   #sim-phase-list      — list of step rows inside the panel
 *   #sim-run-btn         — the FAB / trigger button
 *   #sim-panel-title     — panel heading text
 *   #sim-progress-bar    — <progress> element for simulation progress
 *   #sim-acc-bar         — <div> for live accuracy fill bar  (NEW)
 *   #sim-acc-pct         — <span> showing accuracy % number  (NEW)
 *   #sim-close-btn       — close/collapse button inside panel
 */

const SimulationManager = (() => {

  // ── State ──────────────────────────────────────────────────────────────────

  let _running  = false;
  let _stepDefs = null;
  let _eventSrc = null;

  // ── DOM helpers ────────────────────────────────────────────────────────────

  function _el(id)  { return document.getElementById(id); }
  function _panel() { return _el('sim-panel'); }
  function _list()  { return _el('sim-phase-list'); }
  function _btn()   { return _el('sim-run-btn'); }
  function _pbar()  { return _el('sim-progress-bar'); }

  // ── Panel open / close ─────────────────────────────────────────────────────

  function openPanel()   { _panel()?.classList.add('open'); }
  function closePanel()  { _panel()?.classList.remove('open'); }
  function togglePanel() { _panel()?.classList.toggle('open'); }

  // ── Accuracy bar helpers ───────────────────────────────────────────────────

  const DIM_COLORS = {
    completeness: '#10b981',
    validity:     '#3b82f6',
    consistency:  '#8b5cf6',
    uniqueness:   '#f59e0b',
    integrity:    '#06b6d4',
  };

  function _updateAccuracy(pct, dimension) {
    const bar     = _el('sim-acc-bar');
    const pctEl   = _el('sim-acc-pct');
    const dimEl   = _el('sim-acc-dim');
    const color   = (dimension && DIM_COLORS[dimension]) || '#7c6aff';

    if (bar) {
      bar.style.width      = Math.min(pct, 100) + '%';
      bar.style.background = color;
    }
    if (pctEl) pctEl.textContent = Math.round(pct) + '%';
    if (dimEl && dimension) {
      dimEl.textContent   = dimension.charAt(0).toUpperCase() + dimension.slice(1);
      dimEl.style.color   = color;
      dimEl.style.display = 'inline';
    }
  }

  // ── Fetch step definitions (with caching) ─────────────────────────────────

  async function _fetchSteps() {
    if (_stepDefs) return _stepDefs;
    try {
      const res = await fetch('/simulation/steps');
      if (!res.ok) throw new Error('steps fetch failed');
      const data = await res.json();
      _stepDefs = data.steps;
    } catch {
      _stepDefs = [
        { key: 'load',        label: 'Loading dataset',          description: 'Reading file and detecting format',                         duration_ms: 800,  section: 'upload',      accuracy_dimension: null,            accuracy_contribution: 0   },
        { key: 'inspect',     label: 'Inspecting structure',     description: 'Counting rows, columns — checking Integrity',               duration_ms: 600,  section: 'structure',   accuracy_dimension: 'integrity',     accuracy_contribution: 10  },
        { key: 'stats',       label: 'Computing statistics',     description: 'Mean, median, ranges — checking Validity',                  duration_ms: 900,  section: 'overview',    accuracy_dimension: 'validity',      accuracy_contribution: 25  },
        { key: 'missing',     label: 'Detecting missing values', description: 'Locating NaN/null cells — evaluating Completeness',         duration_ms: 700,  section: 'missing',     accuracy_dimension: 'completeness',  accuracy_contribution: 45  },
        { key: 'correlation', label: 'Building correlations',    description: 'Pearson correlation matrix — evaluating Consistency',       duration_ms: 1000, section: 'correlation', accuracy_dimension: 'consistency',   accuracy_contribution: 60  },
        { key: 'charts',      label: 'Generating charts',        description: 'Histograms and box plots for distribution analysis',        duration_ms: 800,  section: 'charts',      accuracy_dimension: 'validity',      accuracy_contribution: 72  },
        { key: 'nlp',         label: 'Running NLP analysis',     description: 'Detecting text columns — evaluating Uniqueness patterns',   duration_ms: 700,  section: 'nlp',         accuracy_dimension: 'uniqueness',    accuracy_contribution: 82  },
        { key: 'insights',    label: 'Deriving insights',        description: 'Auto-generating observations from statistical patterns',    duration_ms: 600,  section: 'insights',    accuracy_dimension: null,            accuracy_contribution: 92  },
        { key: 'report',      label: 'Finalising report',        description: 'Computing final EDA Accuracy score — packaging results',   duration_ms: 400,  section: null,          accuracy_dimension: null,            accuracy_contribution: 100 },
      ];
    }
    return _stepDefs;
  }

  // ── Build accuracy mini-bar in the panel header ────────────────────────────

  function _buildAccBar() {
    const existing = _el('sim-acc-wrap');
    if (existing) { existing.remove(); }

    const wrap = document.createElement('div');
    wrap.id = 'sim-acc-wrap';
    wrap.style.cssText = `
      padding: 6px 0 8px;
      margin-bottom: 6px;
      border-bottom: 1px solid var(--border, rgba(255,255,255,0.07));
    `;
    wrap.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center;
                  font-size:0.72rem; color:var(--text-muted); margin-bottom:4px;">
        <span>EDA Accuracy</span>
        <span>
          <span id="sim-acc-pct" style="font-weight:700; color:var(--text-secondary);">0%</span>
          &nbsp;·&nbsp;
          <span id="sim-acc-dim" style="font-weight:600; display:none;"></span>
        </span>
      </div>
      <div style="height:5px; border-radius:3px; background:var(--surface-2, rgba(255,255,255,0.08)); overflow:hidden;">
        <div id="sim-acc-bar"
             style="height:100%; width:0%; background:#7c6aff; border-radius:3px;
                    transition:width 0.5s ease, background 0.3s ease;"></div>
      </div>
    `;

    const list = _list();
    if (list && list.parentNode) {
      list.parentNode.insertBefore(wrap, list);
    }
  }

  // ── Build initial step rows (all pending) ──────────────────────────────────

  function _buildStepRows(steps) {
    const list = _list();
    if (!list) return;
    list.innerHTML = '';
    steps.forEach((step, i) => {
      const dimColor = (step.accuracy_dimension && DIM_COLORS[step.accuracy_dimension]) || 'transparent';
      const dimBadge = step.accuracy_dimension
        ? `<span style="font-size:0.65rem; font-weight:600; padding:1px 5px;
                        border-radius:3px; background:${dimColor}22; color:${dimColor};
                        margin-left:5px; vertical-align:middle;">
             ${step.accuracy_dimension}
           </span>`
        : '';

      const row = document.createElement('div');
      row.className   = 'sim-phase pending';
      row.id          = `sim-step-${step.key}`;
      row.dataset.idx = i;
      row.innerHTML   = `
        <span class="sim-dot">○</span>
        <div class="sim-step-body">
          <span class="sim-step-label">${step.label}${dimBadge}</span>
          <span class="sim-step-desc">${step.description}</span>
        </div>
      `;
      list.appendChild(row);
    });
  }

  // ── Mark a step row as running ─────────────────────────────────────────────

  function _setRunning(key) {
    const row = document.getElementById(`sim-step-${key}`);
    if (!row) return;
    row.className = 'sim-phase running';
    row.querySelector('.sim-dot').textContent = '⟳';
    row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ── Mark a step row as done ────────────────────────────────────────────────

  function _setDone(key, section) {
    const row = document.getElementById(`sim-step-${key}`);
    if (!row) return;
    row.className = 'sim-phase done';
    row.querySelector('.sim-dot').textContent = '✓';

    if (section) {
      const labelEl = row.querySelector('.sim-step-label');
      if (labelEl) {
        labelEl.style.cursor         = 'pointer';
        labelEl.style.textDecoration = 'underline dotted';
        labelEl.title                = `Go to ${section}`;
        labelEl.onclick = () => {
          if (window.showSection) window.showSection(section);
          closePanel();
        };
      }
    }
  }

  // ── Update simulation progress bar ────────────────────────────────────────

  function _updateProgress(pct) {
    const bar = _pbar();
    if (bar) bar.value = pct;
  }

  // ── SSE-based live simulation ──────────────────────────────────────────────

  async function _runSSE() {
    return new Promise((resolve, reject) => {
      _eventSrc = new EventSource('/simulation/run');

      _eventSrc.onmessage = (e) => {
        try {
          const data = JSON.parse(e.data);

          if (data.status === 'running') {
            _setRunning(data.key);
            _updateProgress(data.progress);
          } else if (data.status === 'done') {
            _setDone(data.key, data.section);
            _updateProgress(data.progress);
            if (data.accuracy_progress != null) {
              _updateAccuracy(data.accuracy_progress, data.accuracy_dimension);
            }
          } else if (data.status === 'complete') {
            _updateProgress(100);
            _updateAccuracy(100, null);
            _eventSrc.close();
            resolve();
          }
        } catch { /* ignore parse errors */ }
      };

      _eventSrc.onerror = () => {
        _eventSrc.close();
        reject(new Error('Simulation stream error'));
      };
    });
  }

  // ── Local fallback simulation (no SSE) ────────────────────────────────────

  async function _runLocal(steps) {
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      _setRunning(step.key);
      _updateProgress(Math.round(i / steps.length * 100));
      await new Promise(r => setTimeout(r, step.duration_ms || 600));
      _setDone(step.key, step.section);
      if (step.accuracy_contribution != null) {
        _updateAccuracy(step.accuracy_contribution, step.accuracy_dimension);
      }
    }
    _updateProgress(100);
    _updateAccuracy(100, null);
  }

  // ── Main entry point ───────────────────────────────────────────────────────

  async function run() {
    if (_running) return;
    _running = true;

    const btn = _btn();
    if (btn) btn.disabled = true;

    const steps = await _fetchSteps();
    _buildStepRows(steps);
    _buildAccBar();
    _updateAccuracy(0, null);
    openPanel();

    if (window.NotificationManager) {
      window.NotificationManager.add('Simulation started', 'info', null);
    }

    try {
      await _runSSE();
    } catch {
      await _runLocal(steps);
    }

    if (window.NotificationManager) {
      window.NotificationManager.add(
        'Simulation complete — EDA Accuracy calculated',
        'success',
        'quality'
      );
    }

    _running = false;
    if (btn) btn.disabled = false;
  }

  // ── Init ───────────────────────────────────────────────────────────────────

  function init() {
    const runBtn = _btn();
    if (runBtn) runBtn.addEventListener('click', run);

    const closeBtn = _el('sim-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closePanel);

    _fetchSteps();
  }

  return { init, run, openPanel, closePanel, togglePanel };

})();


// ─── Global exports ───────────────────────────────────────────────────────────

window.SimulationManager = SimulationManager;
window.runDemoSimulation = () => SimulationManager.run();

document.addEventListener('DOMContentLoaded', () => {
  SimulationManager.init();
});
