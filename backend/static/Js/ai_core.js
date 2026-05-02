/**
 * ai-core.js — Kore_data-ex  AI Core Engine  v1.0
 * ═══════════════════════════════════════════════════════════
 *
 * Plugs into existing home.html without changing any existing file.
 * Add ONE script tag in home.html before </body>:
 *   <script src="/static/Js/ai-core.js"></script>
 *
 * FEATURES
 * ─────────────────────────────────────────────────────────
 * 1. STREAMING LOG ENGINE
 *    · Real-time AI thought logs in a holographic terminal
 *    · Auto-generates contextual messages based on active section
 *    · Continuous background processing simulation
 *
 * 2. NEURAL NETWORK CANVAS
 *    · Animated nodes + connections
 *    · Pulses traveling through layers
 *    · Reacts to data upload events
 *
 * 3. LIVE METRICS HUD
 *    · CPU / Memory / Model accuracy gauges
 *    · Updates in real-time (simulated)
 *    · Injected into header actions area
 *
 * 4. AUTONOMOUS BEHAVIOR
 *    · System keeps "thinking" when user is idle
 *    · Random insight generation
 *    · Background process indicators
 *
 * 5. DATA FLOW VISUALIZATION
 *    · Particle streams between pipeline stages
 *    · Activates on file upload
 *
 * 6. EVENT BUS
 *    · Emits: MODEL_START, DATA_PROCESSED, TRAINING_UPDATE
 *    · Listens to existing EDA upload events
 *
 * 7. INTERACTIVE CONTROL PANEL
 *    · Floating panel with system controls
 *    · Learning rate slider, noise injection, restart
 * ═══════════════════════════════════════════════════════════
 */

(function () {
  'use strict';

  /* ══════════════════════════════════════════════════════════
     EVENT BUS
  ══════════════════════════════════════════════════════════ */
  const EventBus = {
    _listeners: {},
    on(event, fn) {
      if (!this._listeners[event]) this._listeners[event] = [];
      this._listeners[event].push(fn);
    },
    emit(event, data) {
      (this._listeners[event] || []).forEach(fn => fn(data));
    }
  };

  window.KoreEventBus = EventBus;

  /* ══════════════════════════════════════════════════════════
     CSS INJECTION — AI CORE STYLES
  ══════════════════════════════════════════════════════════ */
  function injectStyles() {
    if (document.getElementById('ai-core-styles')) return;
    const s = document.createElement('style');
    s.id = 'ai-core-styles';
    s.textContent = `
      /* ── AI CORE PANEL ── */
      #ai-core-panel {
        position: fixed;
        bottom: 5rem;
        right: 2rem;
        width: 320px;
        max-height: 440px;
        background: linear-gradient(180deg, rgba(0,8,20,0.97) 0%, rgba(2,10,22,0.97) 100%);
        border: 1px solid rgba(0,200,255,0.2);
        border-radius: 12px;
        z-index: 450;
        box-shadow: 0 0 32px rgba(0,200,255,0.1), 0 8px 40px rgba(0,0,0,0.6);
        backdrop-filter: blur(20px);
        display: none;
        flex-direction: column;
        overflow: hidden;
        transition: all 0.3s cubic-bezier(0.4,0,0.2,1);
      }
      #ai-core-panel.open { display: flex; animation: panelSlideUp 0.3s ease; }
      @keyframes panelSlideUp {
        from { opacity: 0; transform: translateY(16px) scale(0.97); }
        to   { opacity: 1; transform: none; }
      }

      /* Top glow strip */
      #ai-core-panel::before {
        content: '';
        position: absolute; top: 0; left: 0; right: 0; height: 2px;
        background: linear-gradient(90deg, transparent, #00c8ff, #7c3aed, transparent);
        animation: panelTopGlow 3s ease-in-out infinite;
      }
      @keyframes panelTopGlow {
        0%,100% { opacity: 0.7; }
        50%      { opacity: 1; box-shadow: 0 0 8px #00c8ff; }
      }

      /* Panel header */
      #ai-core-header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 10px 14px;
        border-bottom: 1px solid rgba(0,200,255,0.1);
        background: rgba(0,200,255,0.04);
        flex-shrink: 0;
      }
      #ai-core-header-title {
        font-family: 'Orbitron', 'Share Tech Mono', monospace;
        font-size: 0.62rem; font-weight: 700;
        letter-spacing: 0.14em; text-transform: uppercase;
        color: #00c8ff;
        display: flex; align-items: center; gap: 7px;
      }
      .ai-status-dot {
        width: 6px; height: 6px; border-radius: 50%;
        background: #00ff9d;
        box-shadow: 0 0 6px rgba(0,255,157,0.7);
        animation: aiStatusPulse 2s ease-in-out infinite;
      }
      @keyframes aiStatusPulse {
        0%,100% { opacity: 1; transform: scale(1); }
        50%      { opacity: 0.5; transform: scale(0.7); }
      }

      /* Tab buttons */
      #ai-core-tabs {
        display: flex; gap: 2px; padding: 6px 10px;
        border-bottom: 1px solid rgba(0,200,255,0.08);
        flex-shrink: 0;
      }
      .ai-tab-btn {
        flex: 1; padding: 5px 4px;
        background: transparent;
        border: 1px solid transparent;
        border-radius: 5px;
        color: rgba(148,184,208,0.6);
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.55rem; font-weight: 600;
        letter-spacing: 0.08em; text-transform: uppercase;
        cursor: pointer; transition: all 0.2s;
      }
      .ai-tab-btn:hover { color: #00c8ff; border-color: rgba(0,200,255,0.2); }
      .ai-tab-btn.active {
        background: rgba(0,200,255,0.1);
        border-color: rgba(0,200,255,0.3);
        color: #00c8ff;
        box-shadow: 0 0 6px rgba(0,200,255,0.1);
      }

      /* Tab panes */
      .ai-tab-pane { display: none; flex: 1; overflow: hidden; }
      .ai-tab-pane.active { display: flex; flex-direction: column; }

      /* ── LOG TERMINAL ── */
      #ai-log-container {
        flex: 1; overflow-y: auto; padding: 8px 12px;
        font-family: 'Share Tech Mono', 'DM Mono', monospace;
        font-size: 0.68rem;
      }
      .ai-log-entry {
        display: flex; gap: 8px; align-items: flex-start;
        margin-bottom: 4px; line-height: 1.5;
        animation: logFadeIn 0.3s ease;
      }
      @keyframes logFadeIn {
        from { opacity: 0; transform: translateX(-6px); }
        to   { opacity: 1; transform: none; }
      }
      .ai-log-time { color: rgba(74,106,128,0.8); flex-shrink: 0; }
      .ai-log-prefix { flex-shrink: 0; }
      .ai-log-prefix.info    { color: #00c8ff; }
      .ai-log-prefix.success { color: #00ff9d; }
      .ai-log-prefix.warn    { color: #f59e0b; }
      .ai-log-prefix.error   { color: #ef4444; }
      .ai-log-prefix.compute { color: #a78bfa; }
      .ai-log-msg { color: rgba(224,240,255,0.8); }
      .ai-log-msg.typing::after {
        content: '▋';
        animation: blink 0.8s step-end infinite;
        color: #00c8ff;
      }
      @keyframes blink { 0%,100%{opacity:1;} 50%{opacity:0;} }

      /* ── NEURAL NETWORK CANVAS ── */
      #ai-neural-canvas {
        width: 100%; flex: 1;
        display: block;
        background: transparent;
      }

      /* ── METRICS HUD ── */
      #ai-metrics-pane {
        flex: 1; padding: 10px 12px; overflow-y: auto;
      }
      .ai-metric-row {
        margin-bottom: 10px;
      }
      .ai-metric-label {
        display: flex; justify-content: space-between;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.6rem; color: rgba(74,106,128,1);
        margin-bottom: 3px; text-transform: uppercase; letter-spacing: 0.08em;
      }
      .ai-metric-label span:last-child { color: #00c8ff; }
      .ai-metric-bar-bg {
        height: 4px; border-radius: 2px;
        background: rgba(0,200,255,0.08);
        overflow: hidden;
      }
      .ai-metric-bar-fill {
        height: 100%; border-radius: 2px;
        transition: width 1s ease;
      }
      .ai-metric-bar-fill.cyan   { background: linear-gradient(90deg, #00c8ff, #0080ff); box-shadow: 0 0 4px rgba(0,200,255,0.5); }
      .ai-metric-bar-fill.purple { background: linear-gradient(90deg, #7c3aed, #a855f7); box-shadow: 0 0 4px rgba(124,58,237,0.5); }
      .ai-metric-bar-fill.green  { background: linear-gradient(90deg, #00ff9d, #00d4aa); box-shadow: 0 0 4px rgba(0,255,157,0.5); }
      .ai-metric-bar-fill.orange { background: linear-gradient(90deg, #f59e0b, #ef4444); box-shadow: 0 0 4px rgba(245,158,11,0.5); }

      /* ── CONTROLS ── */
      #ai-controls-pane {
        flex: 1; padding: 10px 12px; overflow-y: auto;
      }
      .ai-control-group { margin-bottom: 12px; }
      .ai-control-label {
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.6rem; color: rgba(74,106,128,1);
        text-transform: uppercase; letter-spacing: 0.08em;
        margin-bottom: 5px; display: block;
      }
      .ai-slider {
        width: 100%; height: 3px;
        -webkit-appearance: none; appearance: none;
        background: rgba(0,200,255,0.15); border-radius: 2px; outline: none;
        cursor: pointer;
      }
      .ai-slider::-webkit-slider-thumb {
        -webkit-appearance: none; width: 12px; height: 12px;
        border-radius: 50%;
        background: #00c8ff;
        box-shadow: 0 0 6px rgba(0,200,255,0.7);
        cursor: pointer;
      }
      .ai-toggle-row {
        display: flex; align-items: center; justify-content: space-between;
        margin-bottom: 8px;
      }
      .ai-toggle-label {
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.62rem; color: rgba(224,240,255,0.7);
      }
      .ai-toggle {
        position: relative; width: 32px; height: 16px;
        cursor: pointer;
      }
      .ai-toggle input { display: none; }
      .ai-toggle-track {
        position: absolute; inset: 0;
        background: rgba(0,200,255,0.1);
        border: 1px solid rgba(0,200,255,0.2);
        border-radius: 8px;
        transition: all 0.25s;
      }
      .ai-toggle input:checked ~ .ai-toggle-track {
        background: rgba(0,200,255,0.3);
        border-color: rgba(0,200,255,0.5);
        box-shadow: 0 0 6px rgba(0,200,255,0.3);
      }
      .ai-toggle-thumb {
        position: absolute; top: 2px; left: 2px;
        width: 10px; height: 10px; border-radius: 50%;
        background: rgba(74,106,128,1);
        transition: all 0.25s;
      }
      .ai-toggle input:checked ~ .ai-toggle-thumb {
        left: 18px; background: #00c8ff;
        box-shadow: 0 0 6px rgba(0,200,255,0.8);
      }
      .ai-action-btn {
        width: 100%; padding: 7px;
        background: rgba(0,200,255,0.06);
        border: 1px solid rgba(0,200,255,0.2);
        border-radius: 6px; color: #00c8ff;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.6rem; font-weight: 600;
        text-transform: uppercase; letter-spacing: 0.1em;
        cursor: pointer; margin-bottom: 6px;
        transition: all 0.2s;
      }
      .ai-action-btn:hover {
        background: rgba(0,200,255,0.14);
        border-color: rgba(0,200,255,0.4);
        box-shadow: 0 0 8px rgba(0,200,255,0.15);
      }
      .ai-action-btn.danger {
        border-color: rgba(239,68,68,0.3); color: #ef4444;
        background: rgba(239,68,68,0.05);
      }
      .ai-action-btn.danger:hover { background: rgba(239,68,68,0.12); box-shadow: 0 0 8px rgba(239,68,68,0.2); }

      /* ── CLOSE BTN ── */
      #ai-core-close {
        background: none; border: none;
        color: rgba(74,106,128,1); font-size: 0.9rem;
        cursor: pointer; padding: 2px 5px;
        transition: color 0.2s;
        line-height: 1;
      }
      #ai-core-close:hover { color: #00c8ff; }

      /* ── HUD METRICS BAR in header ── */
      #ai-hud-bar {
        display: flex; align-items: center; gap: 10px;
        padding: 0 12px;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.58rem;
      }
      .ai-hud-metric {
        display: flex; align-items: center; gap: 5px;
        color: rgba(74,106,128,1);
        cursor: pointer;
        transition: color 0.2s;
      }
      .ai-hud-metric:hover { color: #00c8ff; }
      .ai-hud-val { color: #00c8ff; font-weight: 600; }
      .ai-hud-val.warn { color: #f59e0b; }
      .ai-hud-val.good { color: #00ff9d; }
      .ai-hud-sep { color: rgba(0,200,255,0.2); }

      /* ── TRIGGER FAB overlay ── */
      #ai-core-fab {
        position: fixed; bottom: 9rem; right: 2rem;
        width: 40px; height: 40px;
        background: linear-gradient(135deg, rgba(0,200,255,0.15), rgba(124,58,237,0.15));
        border: 1px solid rgba(0,200,255,0.35);
        border-radius: 50%; color: #00c8ff;
        font-size: 1rem; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        z-index: 499;
        box-shadow: 0 0 14px rgba(0,200,255,0.2);
        transition: all 0.2s;
        backdrop-filter: blur(8px);
      }
      #ai-core-fab:hover {
        transform: scale(1.1);
        box-shadow: 0 0 22px rgba(0,200,255,0.4);
        border-color: #00c8ff;
      }

      /* ── OVERLAY NOTIFICATION ── */
      .ai-notif-toast {
        position: fixed; top: 72px; right: 16px;
        background: linear-gradient(135deg, rgba(0,8,20,0.97), rgba(4,12,28,0.97));
        border: 1px solid rgba(0,200,255,0.25);
        border-radius: 8px; padding: 10px 14px;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.65rem; color: rgba(224,240,255,0.9);
        z-index: 9998; max-width: 280px;
        box-shadow: 0 0 20px rgba(0,200,255,0.1);
        animation: toastIn 0.3s ease, toastOut 0.3s ease 3.7s both;
        pointer-events: none;
      }
      .ai-notif-toast::before {
        content: '';
        position: absolute; top: 0; left: 0; right: 0; height: 1px;
        background: linear-gradient(90deg, transparent, #00c8ff, transparent);
      }
      .ai-notif-icon { display: inline-block; margin-right: 6px; }
      @keyframes toastIn  { from { opacity:0; transform:translateX(20px); } to   { opacity:1; transform:none; } }
      @keyframes toastOut { from { opacity:1; } to   { opacity:0; transform:translateX(20px); } }

      /* ── THINKING INDICATOR on section title ── */
      .ai-thinking-badge {
        display: inline-flex; align-items: center; gap: 4px;
        padding: 2px 8px; border-radius: 10px;
        background: rgba(0,200,255,0.08);
        border: 1px solid rgba(0,200,255,0.2);
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.55rem; color: rgba(0,200,255,0.8);
        letter-spacing: 0.06em; margin-left: 10px;
        vertical-align: middle;
        animation: thinkingPulse 2s ease-in-out infinite;
      }
      .ai-thinking-dot {
        width: 5px; height: 5px; border-radius: 50%;
        background: #00c8ff;
        animation: thinkingDot 1.2s ease-in-out infinite;
      }
      @keyframes thinkingPulse { 0%,100%{opacity:0.8;} 50%{opacity:1;} }
      @keyframes thinkingDot   { 0%,100%{transform:scale(1);opacity:1;} 50%{transform:scale(0.5);opacity:0.3;} }
    `;
    document.head.appendChild(s);
  }

  /* ══════════════════════════════════════════════════════════
     LOG MESSAGES DATABASE
  ══════════════════════════════════════════════════════════ */
  const LOG_MESSAGES = {
    idle: [
      { type: 'compute', msg: 'Running background integrity checks...' },
      { type: 'info',    msg: 'Memory buffer optimized — 2.4GB free' },
      { type: 'compute', msg: 'Neural activations stabilized at 0.0023 loss' },
      { type: 'info',    msg: 'Indexing feature space — 144 dimensions mapped' },
      { type: 'success', msg: 'Cache warm — inference latency: 12ms' },
      { type: 'compute', msg: 'Gradient descent: step 1,247 of 10,000' },
      { type: 'info',    msg: 'Checkpoint saved → model_v3_epoch_48.joblib' },
      { type: 'compute', msg: 'Attention heads: 8 × 64d — OK' },
      { type: 'info',    msg: 'Regularization λ=0.001 applied to weights' },
      { type: 'success', msg: 'Validation accuracy: 94.7% ↑ improving' },
      { type: 'compute', msg: 'Layer 3 activation: ReLU — firing 67% neurons' },
      { type: 'info',    msg: 'Dropout mask generated — p=0.3' },
      { type: 'warn',    msg: 'Gradient norm 0.87 — monitoring for explosion' },
      { type: 'compute', msg: 'Batch normalization pass — μ=0.00, σ=1.00' },
      { type: 'info',    msg: 'Learning rate scheduler: cosine annealing' },
    ],
    upload: [
      { type: 'info',    msg: 'File stream received — analyzing headers...' },
      { type: 'compute', msg: 'Detecting delimiter pattern... CSV confirmed' },
      { type: 'info',    msg: 'Schema inference: 12 columns, 45,238 rows' },
      { type: 'compute', msg: 'Type casting pipeline initialized...' },
      { type: 'info',    msg: 'Encoding detection: UTF-8 — clean' },
      { type: 'compute', msg: 'Profiling missing value distribution...' },
      { type: 'warn',    msg: 'Column "age": 3.2% null values detected' },
      { type: 'compute', msg: 'Applying IQR outlier detection — k=1.5' },
      { type: 'success', msg: 'EDA pipeline complete — 847ms total' },
      { type: 'info',    msg: 'Data registered in session store' },
    ],
    eda: [
      { type: 'compute', msg: 'Computing Pearson correlation matrix...' },
      { type: 'info',    msg: 'Skewness analysis: 4 columns right-skewed' },
      { type: 'compute', msg: 'Kurtosis > 3 detected in "revenue" column' },
      { type: 'info',    msg: 'Value counts aggregated — top 50 per column' },
      { type: 'success', msg: 'EDA Accuracy score: 91.4% — Grade A' },
    ],
    ml: [
      { type: 'compute', msg: 'Initializing Random Forest — 100 estimators' },
      { type: 'info',    msg: 'Stratified k-fold split: 80/20 train/test' },
      { type: 'compute', msg: 'Feature importance: top 5 computed' },
      { type: 'warn',    msg: 'Overfitting risk — val_loss diverging at epoch 23' },
      { type: 'compute', msg: 'Early stopping triggered — best epoch: 19' },
      { type: 'success', msg: 'Model trained — F1=0.924, AUC=0.971' },
      { type: 'info',    msg: 'Serializing model → base64 joblib bundle' },
    ],
    quality: [
      { type: 'compute', msg: 'Completeness check — 98.7% non-null' },
      { type: 'info',    msg: 'Validity scoring: type constraints applied' },
      { type: 'compute', msg: 'Consistency: cross-field rules validated' },
      { type: 'success', msg: 'Dataset cleared for ML pipeline ✓' },
    ]
  };

  /* ══════════════════════════════════════════════════════════
     PANEL BUILDER
  ══════════════════════════════════════════════════════════ */
  function buildPanel() {
    if (document.getElementById('ai-core-panel')) return;

    // FAB trigger
    const fab = document.createElement('button');
    fab.id = 'ai-core-fab';
    fab.title = 'AI Core Engine';
    fab.innerHTML = '🧠';
    fab.addEventListener('click', togglePanel);
    document.body.appendChild(fab);

    // Main panel
    const panel = document.createElement('div');
    panel.id = 'ai-core-panel';
    panel.innerHTML = `
      <div id="ai-core-header">
        <div id="ai-core-header-title">
          <span class="ai-status-dot"></span>
          AI CORE ENGINE
        </div>
        <button id="ai-core-close" title="Close">✕</button>
      </div>

      <div id="ai-core-tabs">
        <button class="ai-tab-btn active" data-tab="logs">LOGS</button>
        <button class="ai-tab-btn" data-tab="neural">NEURAL</button>
        <button class="ai-tab-btn" data-tab="metrics">METRICS</button>
        <button class="ai-tab-btn" data-tab="controls">CTRL</button>
      </div>

      <!-- LOG TAB -->
      <div class="ai-tab-pane active" id="ai-tab-logs">
        <div id="ai-log-container"></div>
      </div>

      <!-- NEURAL TAB -->
      <div class="ai-tab-pane" id="ai-tab-neural">
        <canvas id="ai-neural-canvas"></canvas>
      </div>

      <!-- METRICS TAB -->
      <div class="ai-tab-pane" id="ai-tab-metrics">
        <div id="ai-metrics-pane">
          ${buildMetricsHTML()}
        </div>
      </div>

      <!-- CONTROLS TAB -->
      <div class="ai-tab-pane" id="ai-tab-controls">
        <div id="ai-controls-pane">
          ${buildControlsHTML()}
        </div>
      </div>
    `;
    document.body.appendChild(panel);

    // Wire close
    document.getElementById('ai-core-close').addEventListener('click', () => {
      panel.classList.remove('open');
    });

    // Wire tabs
    panel.querySelectorAll('.ai-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        panel.querySelectorAll('.ai-tab-btn').forEach(b => b.classList.remove('active'));
        panel.querySelectorAll('.ai-tab-pane').forEach(p => p.classList.remove('active'));
        btn.classList.add('active');
        document.getElementById(`ai-tab-${btn.dataset.tab}`).classList.add('active');
        if (btn.dataset.tab === 'neural') startNeuralCanvas();
      });
    });

    // Wire control buttons
    panel.querySelectorAll('.ai-action-btn').forEach(btn => {
      btn.addEventListener('click', () => handleControlAction(btn.dataset.action));
    });
  }

  function buildMetricsHTML() {
    const metrics = [
      { id: 'cpu',      label: 'CPU LOAD',       val: 42,  cls: 'cyan'   },
      { id: 'mem',      label: 'MEMORY',         val: 67,  cls: 'purple' },
      { id: 'accuracy', label: 'MODEL ACCURACY', val: 91,  cls: 'green'  },
      { id: 'loss',     label: 'TRAINING LOSS',  val: 23,  cls: 'orange' },
      { id: 'eda',      label: 'EDA SCORE',      val: 88,  cls: 'cyan'   },
      { id: 'latency',  label: 'INFERENCE MS',   val: 12,  cls: 'green'  },
    ];
    return metrics.map(m => `
      <div class="ai-metric-row">
        <div class="ai-metric-label">
          <span>${m.label}</span>
          <span id="ai-mv-${m.id}">${m.val}${m.id === 'latency' ? '' : '%'}</span>
        </div>
        <div class="ai-metric-bar-bg">
          <div class="ai-metric-bar-fill ${m.cls}" id="ai-mb-${m.id}" style="width:${m.val}%"></div>
        </div>
      </div>
    `).join('');
  }

  function buildControlsHTML() {
    return `
      <div class="ai-control-group">
        <label class="ai-control-label">LEARNING RATE</label>
        <input type="range" class="ai-slider" min="1" max="100" value="10"
               oninput="window.KoreAICore.setLR(this.value)">
      </div>
      <div class="ai-control-group">
        <label class="ai-control-label">REGULARIZATION λ</label>
        <input type="range" class="ai-slider" min="0" max="100" value="20">
      </div>
      <div class="ai-control-group">
        <label class="ai-control-label">SYSTEM TOGGLES</label>
        <div class="ai-toggle-row">
          <span class="ai-toggle-label">Autonomous Mode</span>
          <label class="ai-toggle">
            <input type="checkbox" id="ai-toggle-auto" checked
                   onchange="window.KoreAICore.setAutonomous(this.checked)">
            <span class="ai-toggle-track"></span>
            <span class="ai-toggle-thumb"></span>
          </label>
        </div>
        <div class="ai-toggle-row">
          <span class="ai-toggle-label">Background Processing</span>
          <label class="ai-toggle">
            <input type="checkbox" id="ai-toggle-bg" checked>
            <span class="ai-toggle-track"></span>
            <span class="ai-toggle-thumb"></span>
          </label>
        </div>
        <div class="ai-toggle-row">
          <span class="ai-toggle-label">Neural Visualization</span>
          <label class="ai-toggle">
            <input type="checkbox" id="ai-toggle-nn" checked>
            <span class="ai-toggle-track"></span>
            <span class="ai-toggle-thumb"></span>
          </label>
        </div>
      </div>
      <button class="ai-action-btn" data-action="inject-noise">⚡ Inject Noise</button>
      <button class="ai-action-btn" data-action="restart-training">↺ Restart Training</button>
      <button class="ai-action-btn danger" data-action="flush-cache">⚠ Flush Cache</button>
    `;
  }

  function togglePanel() {
    const panel = document.getElementById('ai-core-panel');
    if (!panel) return;
    panel.classList.toggle('open');
    if (panel.classList.contains('open')) {
      const activeTab = panel.querySelector('.ai-tab-btn.active')?.dataset.tab;
      if (activeTab === 'neural') startNeuralCanvas();
    }
  }

  /* ══════════════════════════════════════════════════════════
     HUD BAR (injected into header)
  ══════════════════════════════════════════════════════════ */
  function buildHUD() {
    const actions = document.querySelector('.header-actions');
    if (!actions || document.getElementById('ai-hud-bar')) return;

    const hud = document.createElement('div');
    hud.id = 'ai-hud-bar';
    hud.innerHTML = `
      <div class="ai-hud-metric" title="Click to open AI Core" onclick="window.KoreAICore.toggle()">
        <span>CPU</span>
        <span class="ai-hud-val" id="ai-hud-cpu">42%</span>
        <span class="ai-hud-sep">|</span>
        <span>ACC</span>
        <span class="ai-hud-val good" id="ai-hud-acc">91%</span>
        <span class="ai-hud-sep">|</span>
        <span>🧠</span>
      </div>
    `;
    actions.prepend(hud);
  }

  /* ══════════════════════════════════════════════════════════
     LOG ENGINE
  ══════════════════════════════════════════════════════════ */
  let _logInterval   = null;
  let _currentSection = 'idle';
  const MAX_LOGS = 60;

  function addLog(type, msg, timestamp) {
    const container = document.getElementById('ai-log-container');
    if (!container) return;

    const now = timestamp || new Date();
    const ts  = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;

    const prefixMap = {
      info:    '[INFO]   ',
      success: '[OK]     ',
      warn:    '[WARN]   ',
      error:   '[ERR]    ',
      compute: '[COMPUTE]',
    };

    const entry = document.createElement('div');
    entry.className = 'ai-log-entry';
    entry.innerHTML = `
      <span class="ai-log-time">${ts}</span>
      <span class="ai-log-prefix ${type}">${prefixMap[type] || '[INFO]   '}</span>
      <span class="ai-log-msg typing">${escapeHtml(msg)}</span>
    `;
    container.appendChild(entry);

    // Remove typing class after a tick (simulates character appear)
    setTimeout(() => entry.querySelector('.ai-log-msg')?.classList.remove('typing'), 400);

    // Auto-scroll
    container.scrollTop = container.scrollHeight;

    // Trim old entries
    while (container.children.length > MAX_LOGS) {
      container.removeChild(container.firstChild);
    }
  }

  function getLogsForSection(section) {
    const pool = LOG_MESSAGES[section] || LOG_MESSAGES.idle;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  function startLogEngine() {
    if (_logInterval) clearInterval(_logInterval);

    // Startup sequence
    const boot = [
      { type: 'info',    msg: 'Kore AI Core v1.0 — initializing...' },
      { type: 'compute', msg: 'Loading neural weights from checkpoint' },
      { type: 'info',    msg: 'CUDA/CPU detected — optimizing for inference' },
      { type: 'success', msg: 'System online — all modules nominal ✓' },
    ];

    let i = 0;
    const bootSeq = setInterval(() => {
      if (i >= boot.length) { clearInterval(bootSeq); startContinuousLog(); return; }
      addLog(boot[i].type, boot[i].msg);
      i++;
    }, 500);
  }

  function startContinuousLog() {
    _logInterval = setInterval(() => {
      if (!_autonomousMode) return;
      const log = getLogsForSection(_currentSection);
      addLog(log.type, log.msg);
      // Occasionally emit event bus events
      if (Math.random() < 0.15) {
        EventBus.emit('TRAINING_UPDATE', { accuracy: (85 + Math.random() * 15).toFixed(1) });
      }
    }, 2200 + Math.random() * 1800);
  }

  function setSection(section) {
    _currentSection = LOG_MESSAGES[section] ? section : 'idle';
    // Add a contextual burst when section changes
    const log = getLogsForSection(_currentSection);
    addLog(log.type, log.msg);
  }

  /* ══════════════════════════════════════════════════════════
     NEURAL NETWORK CANVAS
  ══════════════════════════════════════════════════════════ */
  let _nnAnimFrame = null;
  let _nnPulses    = [];

  function startNeuralCanvas() {
    const canvas = document.getElementById('ai-neural-canvas');
    if (!canvas) return;
    const panel = document.getElementById('ai-tab-neural');
    if (!panel) return;

    // Size canvas to pane
    canvas.width  = panel.offsetWidth  || 300;
    canvas.height = panel.offsetHeight || 220;

    const ctx  = canvas.getContext('2d');
    const W    = canvas.width;
    const H    = canvas.height;

    // Define network layers
    const layers = [2, 4, 6, 4, 2];
    const nodes  = [];
    const lx     = W / (layers.length + 1);

    layers.forEach((count, li) => {
      const x = lx * (li + 1);
      for (let ni = 0; ni < count; ni++) {
        const ySpacing = H / (count + 1);
        nodes.push({
          x, y: ySpacing * (ni + 1),
          layer: li, index: ni,
          glow: Math.random(),
          glowDir: 0.02 + Math.random() * 0.02,
        });
      }
    });

    // Add initial pulses
    function spawnPulse() {
      const src = nodes.filter(n => n.layer < layers.length - 1);
      const s   = src[Math.floor(Math.random() * src.length)];
      const tgts = nodes.filter(n => n.layer === s.layer + 1);
      const t   = tgts[Math.floor(Math.random() * tgts.length)];
      if (s && t) _nnPulses.push({ s, t, progress: 0, speed: 0.012 + Math.random() * 0.01, color: Math.random() > 0.5 ? '#00c8ff' : '#7c3aed' });
    }

    function draw() {
      ctx.clearRect(0, 0, W, H);

      // Background
      ctx.fillStyle = 'rgba(0,8,20,0.3)';
      ctx.fillRect(0, 0, W, H);

      // Draw connections
      for (let li = 0; li < layers.length - 1; li++) {
        const srcNodes = nodes.filter(n => n.layer === li);
        const dstNodes = nodes.filter(n => n.layer === li + 1);
        srcNodes.forEach(s => {
          dstNodes.forEach(t => {
            ctx.beginPath();
            ctx.moveTo(s.x, s.y);
            ctx.lineTo(t.x, t.y);
            ctx.strokeStyle = 'rgba(0,200,255,0.07)';
            ctx.lineWidth   = 0.5;
            ctx.stroke();
          });
        });
      }

      // Draw pulses
      _nnPulses = _nnPulses.filter(p => p.progress < 1);
      _nnPulses.forEach(p => {
        const x = p.s.x + (p.t.x - p.s.x) * p.progress;
        const y = p.s.y + (p.t.y - p.s.y) * p.progress;
        ctx.beginPath();
        ctx.arc(x, y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = p.color;
        ctx.shadowColor = p.color;
        ctx.shadowBlur  = 8;
        ctx.fill();
        ctx.shadowBlur = 0;
        p.progress += p.speed;
      });

      // Draw nodes
      nodes.forEach(n => {
        n.glow += n.glowDir;
        if (n.glow > 1 || n.glow < 0.2) n.glowDir *= -1;

        const alpha = 0.4 + n.glow * 0.6;
        const grad  = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, 8);
        grad.addColorStop(0, `rgba(0,200,255,${alpha})`);
        grad.addColorStop(0.5, `rgba(0,200,255,${alpha * 0.3})`);
        grad.addColorStop(1, 'transparent');

        ctx.beginPath();
        ctx.arc(n.x, n.y, 8, 0, Math.PI * 2);
        ctx.fillStyle = grad;
        ctx.fill();

        // Core dot
        ctx.beginPath();
        ctx.arc(n.x, n.y, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = n.layer === 0 || n.layer === layers.length - 1
          ? `rgba(124,58,237,${alpha})`
          : `rgba(0,200,255,${alpha})`;
        ctx.shadowColor = '#00c8ff';
        ctx.shadowBlur  = 6;
        ctx.fill();
        ctx.shadowBlur = 0;
      });

      // Spawn new pulses occasionally
      if (Math.random() < 0.06) spawnPulse();

      _nnAnimFrame = requestAnimationFrame(draw);
    }

    if (_nnAnimFrame) cancelAnimationFrame(_nnAnimFrame);
    for (let i = 0; i < 4; i++) spawnPulse();
    draw();
  }

  function stopNeuralCanvas() {
    if (_nnAnimFrame) { cancelAnimationFrame(_nnAnimFrame); _nnAnimFrame = null; }
  }

  /* ══════════════════════════════════════════════════════════
     METRICS UPDATER
  ══════════════════════════════════════════════════════════ */
  const _metricTargets = { cpu: 42, mem: 67, accuracy: 91, loss: 23, eda: 88, latency: 12 };
  const _metricCurrent = { ...._metricTargets };

  function updateMetrics() {
    // Drift targets
    const drift = (key, min, max, step) => {
      _metricTargets[key] += (Math.random() - 0.5) * step;
      _metricTargets[key] = Math.max(min, Math.min(max, _metricTargets[key]));
    };
    drift('cpu',      15, 90,  8);
    drift('mem',      40, 95,  5);
    drift('accuracy', 70, 99,  3);
    drift('loss',      5, 60,  6);
    drift('eda',      60, 99,  2);
    drift('latency',   5, 50,  4);

    // Animate towards targets
    Object.keys(_metricCurrent).forEach(key => {
      _metricCurrent[key] += (_metricTargets[key] - _metricCurrent[key]) * 0.1;
      const val  = Math.round(_metricCurrent[key]);
      const bar  = document.getElementById(`ai-mb-${key}`);
      const txt  = document.getElementById(`ai-mv-${key}`);
      if (bar) bar.style.width = `${Math.min(val, 100)}%`;
      if (txt) txt.textContent = key === 'latency' ? `${val}ms` : `${val}%`;
    });

    // Update HUD
    const hudCpu = document.getElementById('ai-hud-cpu');
    const hudAcc = document.getElementById('ai-hud-acc');
    if (hudCpu) {
      const cpuVal = Math.round(_metricCurrent.cpu);
      hudCpu.textContent  = `${cpuVal}%`;
      hudCpu.className    = `ai-hud-val${cpuVal > 80 ? ' warn' : ''}`;
    }
    if (hudAcc) {
      const accVal = Math.round(_metricCurrent.accuracy);
      hudAcc.textContent  = `${accVal}%`;
      hudAcc.className    = `ai-hud-val${accVal >= 85 ? ' good' : ' warn'}`;
    }
  }

  /* ══════════════════════════════════════════════════════════
     TOAST NOTIFICATIONS
  ══════════════════════════════════════════════════════════ */
  function showToast(icon, msg) {
    const existing = document.querySelectorAll('.ai-notif-toast');
    existing.forEach(e => e.remove());

    const t = document.createElement('div');
    t.className = 'ai-notif-toast';
    t.innerHTML = `<span class="ai-notif-icon">${icon}</span>${escapeHtml(msg)}`;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 4200);
  }

  /* ══════════════════════════════════════════════════════════
     CONTROL ACTIONS
  ══════════════════════════════════════════════════════════ */
  function handleControlAction(action) {
    switch (action) {
      case 'inject-noise':
        addLog('warn', 'Gaussian noise injected — σ=0.15 — monitoring stability...');
        showToast('⚡', 'Noise injected — observing gradient behavior');
        EventBus.emit('MODEL_START', { mode: 'noise' });
        break;
      case 'restart-training':
        addLog('info', 'Training restart requested — resetting optimizer state...');
        addLog('compute', 'Adam optimizer reset — lr=0.001 — epoch=0');
        showToast('↺', 'Training restarted from epoch 0');
        EventBus.emit('MODEL_START', { mode: 'restart' });
        break;
      case 'flush-cache':
        addLog('warn', 'Cache flush initiated — freeing 1.2GB...');
        addLog('success', 'Cache cleared — memory reclaimed');
        showToast('⚠', 'Cache flushed — 1.2GB freed');
        break;
    }
  }

  /* ══════════════════════════════════════════════════════════
     AUTONOMOUS BEHAVIOR
  ══════════════════════════════════════════════════════════ */
  let _autonomousMode   = true;
  let _idleTimer        = null;
  let _idleInterval     = null;

  function resetIdleTimer() {
    clearTimeout(_idleTimer);
    _idleTimer = setTimeout(startIdleBehavior, 30000); // 30s idle
  }

  function startIdleBehavior() {
    _idleInterval = setInterval(() => {
      if (!_autonomousMode) return;
      const autonomousMsgs = [
        { type: 'compute', msg: 'Auto-scanning dataset for drift patterns...' },
        { type: 'info',    msg: 'Background model health check — nominal' },
        { type: 'compute', msg: 'Recalibrating confidence intervals...' },
        { type: 'info',    msg: 'Idle optimization cycle complete — +0.3% efficiency' },
        { type: 'compute', msg: 'Precomputing feature embeddings for next query...' },
      ];
      const m = autonomousMsgs[Math.floor(Math.random() * autonomousMsgs.length)];
      addLog(m.type, m.msg);
    }, 6000);
  }

  document.addEventListener('mousemove', () => {
    clearInterval(_idleInterval); _idleInterval = null;
    resetIdleTimer();
  });
  document.addEventListener('click', resetIdleTimer);
  document.addEventListener('keydown', resetIdleTimer);

  /* ══════════════════════════════════════════════════════════
     SECTION DETECTION
  ══════════════════════════════════════════════════════════ */
  function hookNavigation() {
    const sectionMap = {
      upload:       'upload',
      overview:     'eda',
      quality:      'quality',
      'eda-accuracy': 'eda',
      structure:    'eda',
      missing:      'eda',
      'value-counts': 'eda',
      charts:       'eda',
      correlation:  'eda',
      insights:     'eda',
      'ml-studio':  'ml',
      predict:      'ml',
    };

    document.querySelectorAll('.nav-item[data-section]').forEach(el => {
      el.addEventListener('click', () => {
        const sec = el.dataset.section;
        const logKey = sectionMap[sec] || 'idle';
        setSection(logKey);
        // Add thinking badge to section title
        setTimeout(() => addThinkingBadge(sec), 100);
      });
    });
  }

  function addThinkingBadge(section) {
    // Remove old badges
    document.querySelectorAll('.ai-thinking-badge').forEach(b => b.remove());
    const titleEl = document.querySelector(`#section-${section} .section-title`);
    if (!titleEl) return;
    const badge = document.createElement('span');
    badge.className = 'ai-thinking-badge';
    badge.innerHTML = '<span class="ai-thinking-dot"></span> AI ANALYZING';
    titleEl.appendChild(badge);
    setTimeout(() => badge.remove(), 5000);
  }

  /* ══════════════════════════════════════════════════════════
     HOOK INTO EXISTING UPLOAD EVENT
  ══════════════════════════════════════════════════════════ */
  function hookUploadEvent() {
    // Intercept the existing uploadFile function if present
    const originalUpload = window.uploadFile;
    if (typeof originalUpload === 'function') {
      window.uploadFile = async function(file) {
        addLog('info', `File received: ${file?.name || 'unknown'}`);
        setSection('upload');
        EventBus.emit('DATA_PROCESSED', { file: file?.name });
        return originalUpload.apply(this, arguments);
      };
    }

    // Also watch for EDA result (globalData)
    let _prevGlobalData = null;
    setInterval(() => {
      if (window._globalDataForCode && window._globalDataForCode !== _prevGlobalData) {
        _prevGlobalData = window._globalDataForCode;
        const acc = window._globalDataForCode?.eda_accuracy?.eda_accuracy;
        if (acc) {
          addLog('success', `EDA complete — accuracy ${acc}% — dataset ready`);
          EventBus.emit('DATA_PROCESSED', { accuracy: acc });
        }
      }
    }, 2000);
  }

  /* ══════════════════════════════════════════════════════════
     HELPER
  ══════════════════════════════════════════════════════════ */
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g,'&amp;').replace(/</g,'&lt;')
      .replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  /* ══════════════════════════════════════════════════════════
     PUBLIC API
  ══════════════════════════════════════════════════════════ */
  window.KoreAICore = {
    toggle:        togglePanel,
    log:           addLog,
    toast:         showToast,
    setAutonomous: (v) => { _autonomousMode = v; },
    setLR:         (v) => addLog('info', `Learning rate set → ${(v/1000).toFixed(4)}`),
    emit:          (e, d) => EventBus.emit(e, d),
  };

  /* ══════════════════════════════════════════════════════════
     INIT
  ══════════════════════════════════════════════════════════ */
  function init() {
    injectStyles();
    buildPanel();
    buildHUD();
    startLogEngine();
    hookNavigation();
    hookUploadEvent();
    resetIdleTimer();

    // Metrics update loop
    setInterval(updateMetrics, 2000);

    // Show welcome toast after 2s
    setTimeout(() => {
      showToast('🧠', 'AI Core Engine online — all systems nominal');
    }, 2000);
  }

  // Wait for DOM
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    // DOM already ready — wait one tick for other scripts
    setTimeout(init, 100);
  }

})();
