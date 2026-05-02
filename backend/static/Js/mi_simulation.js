/**
 * ml-simulation.js — Kore_data-ex  ML Training Simulator  v1.0
 * ═══════════════════════════════════════════════════════════════
 *
 * Add ONE script tag in home.html before </body>:
 *   <script src="/static/Js/ml-simulation.js"></script>
 *
 * FEATURES
 * ─────────────────────────────────────────────────────────────
 * 1. LIVE TRAINING GRAPH
 *    · Dual-line canvas chart: train_acc / val_acc
 *    · Dual-line canvas chart: train_loss / val_loss
 *    · Epoch-by-epoch animation with smooth interpolation
 *    · Hover scrubbing — inspect any epoch's exact values
 *
 * 2. OVERFITTING DETECTOR
 *    · Monitors val_loss divergence in real-time
 *    · Fires warning badge + log alert when gap exceeds threshold
 *    · Early stopping simulation with countdown indicator
 *
 * 3. EPOCH TICKER
 *    · Progress bar + epoch counter HUD
 *    · ETA estimator based on rolling step duration
 *    · Checkpoint saved events at every 10th epoch
 *
 * 4. MODEL COMPARISON PANEL
 *    · Side-by-side mini-charts for last 3 training runs
 *    · Colour-coded: best / current / prev
 *
 * 5. TRAINING CONTROLS
 *    · Play / Pause / Stop / Replay buttons
 *    · Speed multiplier (1× 2× 5×)
 *    · Hooks into KoreEventBus (MODEL_START → triggers new run)
 *
 * 6. INJECTION POINTS
 *    · Auto-injects into #section-ml-studio if present
 *    · Falls back to a floating panel (bottom-left)
 * ═══════════════════════════════════════════════════════════════
 */

(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     STYLE INJECTION
  ═══════════════════════════════════════════════════════════ */
  function injectStyles() {
    if (document.getElementById('ml-sim-styles')) return;
    const s = document.createElement('style');
    s.id = 'ml-sim-styles';
    s.textContent = `
      /* ── MAIN CONTAINER ── */
      #ml-sim-panel {
        position: fixed;
        bottom: 2rem;
        left: 2rem;
        width: 420px;
        background: linear-gradient(180deg, rgba(0,8,20,0.97) 0%, rgba(2,10,22,0.97) 100%);
        border: 1px solid rgba(0,200,255,0.18);
        border-radius: 14px;
        z-index: 440;
        box-shadow: 0 0 40px rgba(0,200,255,0.08), 0 12px 50px rgba(0,0,0,0.7);
        backdrop-filter: blur(24px);
        display: none;
        flex-direction: column;
        overflow: hidden;
        transition: all 0.3s cubic-bezier(0.4,0,0.2,1);
        font-family: 'Share Tech Mono', monospace;
      }
      #ml-sim-panel.open {
        display: flex;
        animation: mlPanelIn 0.35s cubic-bezier(0.34,1.56,0.64,1);
      }
      @keyframes mlPanelIn {
        from { opacity:0; transform:translateY(20px) scale(0.95); }
        to   { opacity:1; transform:none; }
      }

      /* Top gradient line */
      #ml-sim-panel::before {
        content: '';
        position: absolute; top:0; left:0; right:0; height:2px;
        background: linear-gradient(90deg, transparent, #7c3aed 30%, #00c8ff 70%, transparent);
        animation: mlTopGlow 4s ease-in-out infinite;
      }
      @keyframes mlTopGlow {
        0%,100% { opacity:0.6; }
        50%      { opacity:1; filter:blur(1px); }
      }

      /* ── HEADER ── */
      #ml-sim-header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 10px 14px;
        border-bottom: 1px solid rgba(0,200,255,0.08);
        background: rgba(0,200,255,0.03);
        flex-shrink: 0;
      }
      #ml-sim-title {
        font-size: 0.62rem; font-weight: 700;
        letter-spacing: 0.14em; text-transform: uppercase;
        color: #a78bfa;
        display: flex; align-items: center; gap: 8px;
      }
      .ml-status-badge {
        padding: 2px 8px; border-radius: 10px; font-size: 0.55rem;
        font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
      }
      .ml-status-badge.training {
        background: rgba(0,255,157,0.1);
        border: 1px solid rgba(0,255,157,0.3);
        color: #00ff9d;
        animation: mlBadgePulse 1.5s ease-in-out infinite;
      }
      .ml-status-badge.paused {
        background: rgba(245,158,11,0.1);
        border: 1px solid rgba(245,158,11,0.3);
        color: #f59e0b;
      }
      .ml-status-badge.done {
        background: rgba(0,200,255,0.1);
        border: 1px solid rgba(0,200,255,0.3);
        color: #00c8ff;
      }
      @keyframes mlBadgePulse {
        0%,100% { opacity:1; } 50% { opacity:0.6; }
      }
      #ml-sim-close {
        background: none; border: none;
        color: rgba(74,106,128,1); font-size: 0.9rem;
        cursor: pointer; padding: 2px 5px; line-height: 1;
        transition: color 0.2s;
      }
      #ml-sim-close:hover { color: #a78bfa; }

      /* ── EPOCH PROGRESS BAR ── */
      #ml-epoch-bar-wrap {
        padding: 8px 14px 6px;
        border-bottom: 1px solid rgba(0,200,255,0.06);
        flex-shrink: 0;
      }
      .ml-epoch-meta {
        display: flex; justify-content: space-between;
        font-size: 0.58rem; color: rgba(74,106,128,1);
        margin-bottom: 5px;
      }
      .ml-epoch-meta span:last-child { color: rgba(148,184,208,0.8); }
      .ml-epoch-track {
        height: 3px; border-radius: 2px;
        background: rgba(124,58,237,0.12);
        overflow: visible; position: relative;
      }
      #ml-epoch-fill {
        height: 100%; border-radius: 2px;
        background: linear-gradient(90deg, #7c3aed, #a855f7, #00c8ff);
        transition: width 0.4s ease;
        position: relative;
      }
      #ml-epoch-fill::after {
        content: '';
        position: absolute; right: -3px; top: -3px;
        width: 9px; height: 9px; border-radius: 50%;
        background: #00c8ff;
        box-shadow: 0 0 8px rgba(0,200,255,0.8);
      }

      /* ── CHARTS AREA ── */
      #ml-charts-wrap {
        display: grid; grid-template-columns: 1fr 1fr;
        gap: 8px; padding: 10px 12px;
        flex-shrink: 0;
      }
      .ml-chart-box {
        position: relative;
        background: rgba(0,200,255,0.02);
        border: 1px solid rgba(0,200,255,0.08);
        border-radius: 8px;
        overflow: hidden;
      }
      .ml-chart-label {
        position: absolute; top: 6px; left: 8px;
        font-size: 0.52rem; color: rgba(74,106,128,1);
        letter-spacing: 0.1em; text-transform: uppercase;
        z-index: 1;
        pointer-events: none;
      }
      .ml-chart-canvas {
        display: block; width: 100%; height: 90px;
      }
      .ml-chart-legend {
        display: flex; gap: 10px;
        padding: 4px 8px;
        border-top: 1px solid rgba(0,200,255,0.06);
        font-size: 0.52rem;
      }
      .ml-legend-item { display: flex; align-items: center; gap: 4px; color: rgba(148,184,208,0.7); }
      .ml-legend-dot { width: 6px; height: 2px; border-radius: 1px; }

      /* ── METRICS ROW ── */
      #ml-metrics-row {
        display: grid; grid-template-columns: repeat(4, 1fr);
        gap: 0;
        border-top: 1px solid rgba(0,200,255,0.08);
        border-bottom: 1px solid rgba(0,200,255,0.08);
        flex-shrink: 0;
      }
      .ml-metric-cell {
        padding: 8px 10px;
        border-right: 1px solid rgba(0,200,255,0.06);
      }
      .ml-metric-cell:last-child { border-right: none; }
      .ml-metric-cell-label {
        font-size: 0.5rem; color: rgba(74,106,128,1);
        letter-spacing: 0.08em; text-transform: uppercase;
        margin-bottom: 3px;
      }
      .ml-metric-cell-val {
        font-size: 0.78rem; font-weight: 700; color: #00c8ff;
        transition: color 0.3s;
      }
      .ml-metric-cell-val.up   { color: #00ff9d; }
      .ml-metric-cell-val.down { color: #ef4444; }
      .ml-metric-cell-delta {
        font-size: 0.5rem; color: rgba(74,106,128,1); margin-top: 1px;
      }

      /* ── OVERFIT WARNING ── */
      #ml-overfit-alert {
        display: none;
        margin: 8px 12px;
        padding: 8px 12px;
        border-radius: 8px;
        background: rgba(239,68,68,0.06);
        border: 1px solid rgba(239,68,68,0.25);
        font-size: 0.62rem; color: rgba(239,100,100,0.9);
        animation: overfitPulse 2s ease-in-out infinite;
        flex-shrink: 0;
      }
      #ml-overfit-alert.visible { display: flex; align-items: center; gap: 8px; }
      @keyframes overfitPulse {
        0%,100% { border-color: rgba(239,68,68,0.25); }
        50%      { border-color: rgba(239,68,68,0.6); box-shadow: 0 0 10px rgba(239,68,68,0.1); }
      }
      .ml-overfit-icon { font-size: 0.9rem; flex-shrink: 0; }

      /* ── CONTROLS ── */
      #ml-controls {
        display: flex; align-items: center; gap: 8px;
        padding: 8px 12px;
        border-top: 1px solid rgba(0,200,255,0.06);
        flex-shrink: 0;
      }
      .ml-ctrl-btn {
        padding: 5px 10px;
        background: rgba(124,58,237,0.08);
        border: 1px solid rgba(124,58,237,0.2);
        border-radius: 6px; color: #a78bfa;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.58rem; font-weight: 600;
        letter-spacing: 0.08em; text-transform: uppercase;
        cursor: pointer; transition: all 0.2s;
      }
      .ml-ctrl-btn:hover {
        background: rgba(124,58,237,0.18);
        border-color: rgba(124,58,237,0.4);
        box-shadow: 0 0 8px rgba(124,58,237,0.2);
      }
      .ml-ctrl-btn.active {
        background: rgba(0,200,255,0.12);
        border-color: rgba(0,200,255,0.35);
        color: #00c8ff;
      }
      .ml-speed-group {
        margin-left: auto; display: flex; gap: 4px; align-items: center;
      }
      .ml-speed-label { font-size: 0.52rem; color: rgba(74,106,128,1); }
      .ml-speed-btn {
        padding: 3px 7px;
        background: rgba(0,200,255,0.05);
        border: 1px solid rgba(0,200,255,0.12);
        border-radius: 4px; color: rgba(148,184,208,0.6);
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.52rem; cursor: pointer; transition: all 0.18s;
      }
      .ml-speed-btn.active {
        background: rgba(0,200,255,0.14);
        border-color: rgba(0,200,255,0.35);
        color: #00c8ff;
      }

      /* ── COMPARISON PANEL ── */
      #ml-compare-wrap {
        padding: 8px 12px 10px;
        border-top: 1px solid rgba(0,200,255,0.06);
        flex-shrink: 0;
      }
      .ml-compare-title {
        font-size: 0.52rem; color: rgba(74,106,128,1);
        letter-spacing: 0.1em; text-transform: uppercase;
        margin-bottom: 7px;
      }
      #ml-compare-grid {
        display: grid; grid-template-columns: repeat(3,1fr); gap: 6px;
      }
      .ml-compare-card {
        padding: 6px 8px;
        background: rgba(0,200,255,0.02);
        border: 1px solid rgba(0,200,255,0.07);
        border-radius: 6px;
      }
      .ml-compare-card.best { border-color: rgba(0,255,157,0.25); }
      .ml-compare-card.current { border-color: rgba(0,200,255,0.25); }
      .ml-compare-card-label {
        font-size: 0.5rem; color: rgba(74,106,128,1);
        text-transform: uppercase; letter-spacing: 0.08em;
        margin-bottom: 3px;
      }
      .ml-compare-acc {
        font-size: 0.78rem; font-weight: 700;
      }
      .ml-compare-acc.best    { color: #00ff9d; }
      .ml-compare-acc.current { color: #00c8ff; }
      .ml-compare-acc.prev    { color: #a78bfa; }
      .ml-compare-mini {
        width: 100%; height: 28px; display: block;
        margin-top: 4px;
      }

      /* ── FAB TRIGGER ── */
      #ml-sim-fab {
        position: fixed; bottom: 9rem; left: 2rem;
        width: 40px; height: 40px;
        background: linear-gradient(135deg, rgba(124,58,237,0.15), rgba(0,200,255,0.1));
        border: 1px solid rgba(124,58,237,0.35);
        border-radius: 50%; color: #a78bfa;
        font-size: 1rem; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        z-index: 499;
        box-shadow: 0 0 14px rgba(124,58,237,0.2);
        transition: all 0.2s;
        backdrop-filter: blur(8px);
      }
      #ml-sim-fab:hover {
        transform: scale(1.1);
        box-shadow: 0 0 22px rgba(124,58,237,0.45);
        border-color: #a78bfa;
      }

      /* Tooltip on hover */
      #ml-chart-tooltip {
        position: absolute; pointer-events: none;
        padding: 5px 9px;
        background: rgba(0,8,20,0.95);
        border: 1px solid rgba(0,200,255,0.2);
        border-radius: 6px;
        font-family: 'Share Tech Mono', monospace;
        font-size: 0.58rem; color: rgba(224,240,255,0.9);
        white-space: nowrap; z-index: 10;
        display: none;
      }
    `;
    document.head.appendChild(s);
  }

  /* ═══════════════════════════════════════════════════════════
     DATA MODEL — generates realistic training curves
  ═══════════════════════════════════════════════════════════ */
  const TOTAL_EPOCHS = 50;

  function generateTrainingData(seed) {
    seed = seed || Math.random();
    const rng = seededRng(seed);
    const data = [];

    let tAcc = 0.50, vAcc = 0.48;
    let tLoss = 1.8,  vLoss = 1.9;

    for (let e = 0; e < TOTAL_EPOCHS; e++) {
      // Simulate learning: fast gain early, slow improvement later
      const lr_factor = Math.max(0.02, 1 - e / TOTAL_EPOCHS);
      tAcc  += lr_factor * (0.012 + rng() * 0.015);
      tLoss -= lr_factor * (0.03  + rng() * 0.04);

      // Val lags, with slight divergence after epoch 30 (mild overfit)
      const overfit = e > 30 ? (e - 30) * 0.002 * rng() : 0;
      vAcc  = tAcc  - (0.02 + rng() * 0.04) - overfit;
      vLoss = tLoss + (0.05 + rng() * 0.06) + overfit;

      // Clamp
      tAcc  = Math.min(tAcc,  0.995);
      vAcc  = Math.max(Math.min(vAcc, 0.99), 0.3);
      tLoss = Math.max(tLoss, 0.02);
      vLoss = Math.max(vLoss, 0.03);

      // Add noise
      data.push({
        epoch: e + 1,
        tAcc:  parseFloat((tAcc  + (rng() - 0.5) * 0.01).toFixed(4)),
        vAcc:  parseFloat((vAcc  + (rng() - 0.5) * 0.012).toFixed(4)),
        tLoss: parseFloat((tLoss + (rng() - 0.5) * 0.02).toFixed(4)),
        vLoss: parseFloat((vLoss + (rng() - 0.5) * 0.025).toFixed(4)),
      });
    }
    return data;
  }

  function seededRng(seed) {
    let s = seed * 0xffffffff | 0;
    return () => {
      s = Math.imul(s ^ (s >>> 14), 0x5f375a85) | 0;
      s = Math.imul(s ^ (s >>> 15), 0x1b29a7d5) | 0;
      return ((s >>> 0) / 0xffffffff);
    };
  }

  /* ═══════════════════════════════════════════════════════════
     STATE
  ═══════════════════════════════════════════════════════════ */
  const State = {
    data:          [],
    currentEpoch:  0,
    playing:       false,
    speed:         1,
    runHistory:    [],    // last 3 runs [{seed, finalAcc, finalLoss}]
    intervalId:    null,
    startTime:     null,
    overfitSeen:   false,
  };

  /* ═══════════════════════════════════════════════════════════
     BUILD PANEL HTML
  ═══════════════════════════════════════════════════════════ */
  function buildPanel() {
    if (document.getElementById('ml-sim-panel')) return;

    // FAB
    const fab = document.createElement('button');
    fab.id = 'ml-sim-fab';
    fab.title = 'ML Training Simulation';
    fab.innerHTML = '📈';
    fab.addEventListener('click', togglePanel);
    document.body.appendChild(fab);

    const panel = document.createElement('div');
    panel.id = 'ml-sim-panel';
    panel.innerHTML = `
      <div id="ml-sim-header">
        <div id="ml-sim-title">
          <span>ML TRAINING SIM</span>
          <span class="ml-status-badge done" id="ml-status-badge">READY</span>
        </div>
        <button id="ml-sim-close">✕</button>
      </div>

      <!-- Epoch Progress -->
      <div id="ml-epoch-bar-wrap">
        <div class="ml-epoch-meta">
          <span>EPOCH <span id="ml-epoch-cur">0</span> / ${TOTAL_EPOCHS}</span>
          <span id="ml-eta">ETA: —</span>
        </div>
        <div class="ml-epoch-track">
          <div id="ml-epoch-fill" style="width:0%"></div>
        </div>
      </div>

      <!-- Charts -->
      <div id="ml-charts-wrap">
        <div class="ml-chart-box">
          <div class="ml-chart-label">ACCURACY</div>
          <canvas class="ml-chart-canvas" id="ml-chart-acc"></canvas>
          <div class="ml-chart-legend">
            <div class="ml-legend-item">
              <div class="ml-legend-dot" style="background:#00c8ff"></div>
              <span>Train</span>
            </div>
            <div class="ml-legend-item">
              <div class="ml-legend-dot" style="background:#a78bfa"></div>
              <span>Val</span>
            </div>
          </div>
        </div>
        <div class="ml-chart-box">
          <div class="ml-chart-label">LOSS</div>
          <canvas class="ml-chart-canvas" id="ml-chart-loss"></canvas>
          <div class="ml-chart-legend">
            <div class="ml-legend-item">
              <div class="ml-legend-dot" style="background:#00ff9d"></div>
              <span>Train</span>
            </div>
            <div class="ml-legend-item">
              <div class="ml-legend-dot" style="background:#f59e0b"></div>
              <span>Val</span>
            </div>
          </div>
        </div>
      </div>

      <!-- Metrics -->
      <div id="ml-metrics-row">
        <div class="ml-metric-cell">
          <div class="ml-metric-cell-label">Train Acc</div>
          <div class="ml-metric-cell-val" id="ml-mv-tacc">—</div>
          <div class="ml-metric-cell-delta" id="ml-md-tacc">—</div>
        </div>
        <div class="ml-metric-cell">
          <div class="ml-metric-cell-label">Val Acc</div>
          <div class="ml-metric-cell-val" id="ml-mv-vacc">—</div>
          <div class="ml-metric-cell-delta" id="ml-md-vacc">—</div>
        </div>
        <div class="ml-metric-cell">
          <div class="ml-metric-cell-label">Train Loss</div>
          <div class="ml-metric-cell-val" id="ml-mv-tloss">—</div>
          <div class="ml-metric-cell-delta" id="ml-md-tloss">—</div>
        </div>
        <div class="ml-metric-cell">
          <div class="ml-metric-cell-label">Val Loss</div>
          <div class="ml-metric-cell-val" id="ml-mv-vloss">—</div>
          <div class="ml-metric-cell-delta" id="ml-md-vloss">—</div>
        </div>
      </div>

      <!-- Overfitting Warning -->
      <div id="ml-overfit-alert">
        <span class="ml-overfit-icon">⚠</span>
        <span id="ml-overfit-msg">Overfitting detected — validation loss diverging</span>
      </div>

      <!-- Controls -->
      <div id="ml-controls">
        <button class="ml-ctrl-btn" id="ml-btn-play">▶ Play</button>
        <button class="ml-ctrl-btn" id="ml-btn-pause">⏸ Pause</button>
        <button class="ml-ctrl-btn" id="ml-btn-stop">■ Stop</button>
        <button class="ml-ctrl-btn" id="ml-btn-replay">↺ New Run</button>
        <div class="ml-speed-group">
          <span class="ml-speed-label">SPEED</span>
          <button class="ml-speed-btn active" data-speed="1">1×</button>
          <button class="ml-speed-btn" data-speed="2">2×</button>
          <button class="ml-speed-btn" data-speed="5">5×</button>
        </div>
      </div>

      <!-- Comparison -->
      <div id="ml-compare-wrap">
        <div class="ml-compare-title">RUN COMPARISON</div>
        <div id="ml-compare-grid">
          <div class="ml-compare-card" id="ml-cmp-0">
            <div class="ml-compare-card-label">Best</div>
            <div class="ml-compare-acc best" id="ml-cmp-acc-0">—</div>
            <canvas class="ml-compare-mini" id="ml-cmp-canvas-0"></canvas>
          </div>
          <div class="ml-compare-card current" id="ml-cmp-1">
            <div class="ml-compare-card-label">Current</div>
            <div class="ml-compare-acc current" id="ml-cmp-acc-1">—</div>
            <canvas class="ml-compare-mini" id="ml-cmp-canvas-1"></canvas>
          </div>
          <div class="ml-compare-card" id="ml-cmp-2">
            <div class="ml-compare-card-label">Prev</div>
            <div class="ml-compare-acc prev" id="ml-cmp-acc-2">—</div>
            <canvas class="ml-compare-mini" id="ml-cmp-canvas-2"></canvas>
          </div>
        </div>
      </div>

      <!-- Tooltip -->
      <div id="ml-chart-tooltip"></div>
    `;
    document.body.appendChild(panel);

    // Wire close
    document.getElementById('ml-sim-close').addEventListener('click', () => {
      panel.classList.remove('open');
    });

    // Wire control buttons
    document.getElementById('ml-btn-play').addEventListener('click', play);
    document.getElementById('ml-btn-pause').addEventListener('click', pause);
    document.getElementById('ml-btn-stop').addEventListener('click', stop);
    document.getElementById('ml-btn-replay').addEventListener('click', newRun);

    // Speed buttons
    panel.querySelectorAll('.ml-speed-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        panel.querySelectorAll('.ml-speed-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        State.speed = parseInt(btn.dataset.speed);
        if (State.playing) { clearInterval(State.intervalId); startTick(); }
      });
    });

    // Canvas hover tooltips
    setupChartHover('ml-chart-acc');
    setupChartHover('ml-chart-loss');

    // Start first run
    newRun(false);
  }

  /* ═══════════════════════════════════════════════════════════
     PLAYBACK ENGINE
  ═══════════════════════════════════════════════════════════ */
  function newRun(autoPlay) {
    stop();
    State.data         = generateTrainingData(Math.random());
    State.currentEpoch = 0;
    State.overfitSeen  = false;
    setStatusBadge('training');
    clearChart('ml-chart-acc');
    clearChart('ml-chart-loss');
    hideOverfitAlert();
    updateMetricCells(null);
    if (autoPlay !== false) play();
  }

  function play() {
    if (State.playing) return;
    if (State.currentEpoch >= TOTAL_EPOCHS) { newRun(); return; }
    State.playing   = true;
    State.startTime = State.startTime || Date.now();
    setStatusBadge('training');
    startTick();
  }

  function pause() {
    if (!State.playing) return;
    State.playing = false;
    clearInterval(State.intervalId);
    setStatusBadge('paused');
  }

  function stop() {
    State.playing = false;
    clearInterval(State.intervalId);
    State.intervalId = null;
    setStatusBadge('done');
  }

  function startTick() {
    const msPerEpoch = Math.max(80, 600 / State.speed);
    State.intervalId = setInterval(tick, msPerEpoch);
  }

  function tick() {
    if (State.currentEpoch >= TOTAL_EPOCHS) {
      stop();
      saveRun();
      // Notify ai-core
      if (window.KoreAICore) {
        const final = State.data[TOTAL_EPOCHS - 1];
        window.KoreAICore.log('success',
          `Training complete — val_acc=${(final.vAcc*100).toFixed(1)}% val_loss=${final.vLoss.toFixed(3)}`);
        window.KoreAICore.toast('📈', `Run complete — Best val acc: ${(final.vAcc*100).toFixed(1)}%`);
      }
      if (window.KoreEventBus) window.KoreEventBus.emit('TRAINING_UPDATE', { done: true });
      return;
    }

    State.currentEpoch++;
    const ep = State.data[State.currentEpoch - 1];

    // Update epoch bar
    const pct = (State.currentEpoch / TOTAL_EPOCHS * 100).toFixed(1);
    document.getElementById('ml-epoch-fill').style.width = `${pct}%`;
    document.getElementById('ml-epoch-cur').textContent  = State.currentEpoch;

    // ETA
    if (State.startTime) {
      const elapsed = (Date.now() - State.startTime) / 1000;
      const rate    = State.currentEpoch / elapsed;
      const rem     = (TOTAL_EPOCHS - State.currentEpoch) / rate;
      document.getElementById('ml-eta').textContent = `ETA: ${formatTime(rem)}`;
    }

    // Draw new point on charts
    drawChartPoint('ml-chart-acc',  State.currentEpoch,
      ep.tAcc, ep.vAcc, [0,0.5,1.0], '#00c8ff', '#a78bfa');
    drawChartPoint('ml-chart-loss', State.currentEpoch,
      ep.tLoss, ep.vLoss, [0, 2.0, 0], '#00ff9d', '#f59e0b');

    // Metric cells
    const prev = State.currentEpoch > 1 ? State.data[State.currentEpoch - 2] : null;
    updateMetricCells(ep, prev);

    // Checkpoint every 10 epochs
    if (State.currentEpoch % 10 === 0 && window.KoreAICore) {
      window.KoreAICore.log('info', `Checkpoint saved — epoch_${State.currentEpoch}_val_acc_${(ep.vAcc*100).toFixed(0)}.joblib`);
    }

    // Overfitting detection
    if (State.currentEpoch > 5) {
      const gap = ep.vLoss - ep.tLoss;
      if (gap > 0.25 && !State.overfitSeen) {
        State.overfitSeen = true;
        showOverfitAlert(ep);
        if (window.KoreAICore) {
          window.KoreAICore.log('warn',
            `Overfitting detected @ epoch ${State.currentEpoch} — val_loss gap: ${gap.toFixed(3)}`);
        }
      }
    }
  }

  /* ═══════════════════════════════════════════════════════════
     CHART DRAWING — incremental canvas approach
  ═══════════════════════════════════════════════════════════ */
  function getCanvas(id) {
    const el = document.getElementById(id);
    if (!el) return null;
    // Sync CSS size to pixel size once
    if (!el._sized) {
      el.width  = el.offsetWidth  * (window.devicePixelRatio || 1);
      el.height = el.offsetHeight * (window.devicePixelRatio || 1);
      el._sized = true;
      el._points1 = [];
      el._points2 = [];
    }
    return el;
  }

  function clearChart(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el._sized  = false;
    el._points1 = [];
    el._points2 = [];
    const ctx = el.getContext('2d');
    ctx.clearRect(0, 0, el.width, el.height);
  }

  function drawChartPoint(id, epoch, val1, val2, yRange, color1, color2) {
    const el = getCanvas(id);
    if (!el) return;
    const ctx = el.getContext('2d');
    const W = el.width, H = el.height;
    const PAD = { t: 14 * (window.devicePixelRatio||1), b: 6 * (window.devicePixelRatio||1),
                  l: 4  * (window.devicePixelRatio||1), r: 4 * (window.devicePixelRatio||1) };
    const dpr = window.devicePixelRatio || 1;

    const [yMin, yMax] = getYRange(id, val1, val2, yRange);
    const plotW = W - PAD.l - PAD.r;
    const plotH = H - PAD.t - PAD.b;

    function toX(ep) { return PAD.l + ((ep - 1) / (TOTAL_EPOCHS - 1)) * plotW; }
    function toY(v)  { return PAD.t + (1 - (v - yMin) / (yMax - yMin)) * plotH; }

    // Full redraw (smooth curves)
    ctx.clearRect(0, 0, W, H);

    // Grid lines
    ctx.strokeStyle = 'rgba(0,200,255,0.05)';
    ctx.lineWidth   = 0.5 * dpr;
    for (let i = 0; i <= 4; i++) {
      const y = PAD.t + (plotH / 4) * i;
      ctx.beginPath(); ctx.moveTo(PAD.l, y); ctx.lineTo(W - PAD.r, y); ctx.stroke();
    }

    // Y axis labels
    ctx.fillStyle   = 'rgba(74,106,128,0.7)';
    ctx.font        = `${8 * dpr}px 'Share Tech Mono', monospace`;
    ctx.textAlign   = 'left';
    const topLabel  = yMax.toFixed(yMax < 2 ? 2 : 1);
    const botLabel  = yMin.toFixed(yMin < 2 ? 2 : 1);
    ctx.fillText(topLabel, PAD.l + 2 * dpr, PAD.t + 8 * dpr);
    ctx.fillText(botLabel, PAD.l + 2 * dpr, H - PAD.b - 2 * dpr);

    // Store new points
    el._points1.push({ ep: epoch, v: val1 });
    el._points2.push({ ep: epoch, v: val2 });

    // Draw filled area under line 1 (translucent)
    if (el._points1.length > 1) {
      ctx.beginPath();
      ctx.moveTo(toX(el._points1[0].ep), toY(el._points1[0].v));
      el._points1.forEach(p => ctx.lineTo(toX(p.ep), toY(p.v)));
      ctx.lineTo(toX(el._points1[el._points1.length-1].ep), H - PAD.b);
      ctx.lineTo(toX(el._points1[0].ep), H - PAD.b);
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, PAD.t, 0, H - PAD.b);
      grad.addColorStop(0,   hexToRgba(color1, 0.15));
      grad.addColorStop(1,   hexToRgba(color1, 0.0));
      ctx.fillStyle = grad;
      ctx.fill();
    }

    // Draw line 1
    drawLine(ctx, el._points1, toX, toY, color1, 1.5 * dpr);

    // Draw line 2
    drawLine(ctx, el._points2, toX, toY, color2, 1.5 * dpr, [4*dpr, 3*dpr]);

    // Endpoint dots
    if (el._points1.length > 0) {
      const last1 = el._points1[el._points1.length-1];
      drawDot(ctx, toX(last1.ep), toY(last1.v), color1, 3 * dpr);
    }
    if (el._points2.length > 0) {
      const last2 = el._points2[el._points2.length-1];
      drawDot(ctx, toX(last2.ep), toY(last2.v), color2, 3 * dpr);
    }
  }

  function getYRange(id, v1, v2, hint) {
    const el = document.getElementById(id);
    if (!el) return [0, 1];
    const all = [...(el._points1 || []).map(p=>p.v), ...(el._points2||[]).map(p=>p.v), v1, v2];
    const mn  = Math.min(...all);
    const mx  = Math.max(...all);
    const pad = (mx - mn) * 0.12 || 0.05;
    return [Math.max(hint[0], mn - pad), Math.min(hint[1] || 1, mx + pad)];
  }

  function drawLine(ctx, pts, toX, toY, color, lw, dash) {
    if (pts.length < 2) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth   = lw;
    ctx.shadowColor = color;
    ctx.shadowBlur  = 4;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(toX(pts[0].ep), toY(pts[0].v));
    pts.forEach(p => ctx.lineTo(toX(p.ep), toY(p.v)));
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  function drawDot(ctx, x, y, color, r) {
    ctx.save();
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI*2);
    ctx.fillStyle = color;
    ctx.shadowColor = color; ctx.shadowBlur = 6;
    ctx.fill();
    ctx.restore();
  }

  function hexToRgba(hex, a) {
    const r = parseInt(hex.slice(1,3),16);
    const g = parseInt(hex.slice(3,5),16);
    const b = parseInt(hex.slice(5,7),16);
    return `rgba(${r},${g},${b},${a})`;
  }

  /* ═══════════════════════════════════════════════════════════
     CHART HOVER TOOLTIP
  ═══════════════════════════════════════════════════════════ */
  function setupChartHover(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('mousemove', (e) => {
      const tooltip = document.getElementById('ml-chart-tooltip');
      if (!tooltip || !el._points1 || !el._points1.length) return;
      const rect   = el.getBoundingClientRect();
      const xRatio = (e.clientX - rect.left) / rect.width;
      const epIdx  = Math.round(xRatio * (TOTAL_EPOCHS - 1));
      const p1     = el._points1[epIdx];
      const p2     = el._points2[epIdx];
      if (p1 && p2) {
        const isAcc = id.includes('acc');
        tooltip.style.display = 'block';
        tooltip.style.left    = `${e.clientX - rect.left + 8}px`;
        tooltip.style.top     = `${e.clientY - rect.top - 30}px`;
        tooltip.innerHTML = isAcc
          ? `EP ${p1.ep} &nbsp;|&nbsp; T: ${(p1.v*100).toFixed(1)}% &nbsp;|&nbsp; V: ${(p2.v*100).toFixed(1)}%`
          : `EP ${p1.ep} &nbsp;|&nbsp; T: ${p1.v.toFixed(4)} &nbsp;|&nbsp; V: ${p2.v.toFixed(4)}`;
      }
    });
    el.addEventListener('mouseleave', () => {
      const t = document.getElementById('ml-chart-tooltip');
      if (t) t.style.display = 'none';
    });
  }

  /* ═══════════════════════════════════════════════════════════
     METRIC CELLS
  ═══════════════════════════════════════════════════════════ */
  function updateMetricCells(ep, prev) {
    if (!ep) {
      ['tacc','vacc','tloss','vloss'].forEach(k => {
        const v = document.getElementById(`ml-mv-${k}`);
        const d = document.getElementById(`ml-md-${k}`);
        if (v) { v.textContent = '—'; v.className = 'ml-metric-cell-val'; }
        if (d) d.textContent = '—';
      });
      return;
    }
    const setCell = (key, val, prevVal, fmt, higherBetter) => {
      const el  = document.getElementById(`ml-mv-${key}`);
      const del = document.getElementById(`ml-md-${key}`);
      if (!el) return;
      el.textContent = fmt(val);
      if (prevVal !== undefined) {
        const diff  = val - prevVal;
        const better = higherBetter ? diff > 0 : diff < 0;
        el.className = `ml-metric-cell-val ${better ? 'up' : diff === 0 ? '' : 'down'}`;
        if (del) del.textContent = `${diff >= 0 ? '+' : ''}${fmt(diff)}`;
      }
    };
    const pct  = v => `${(v*100).toFixed(1)}%`;
    const fx4  = v => v.toFixed(4);
    setCell('tacc',  ep.tAcc,  prev?.tAcc,  pct, true);
    setCell('vacc',  ep.vAcc,  prev?.vAcc,  pct, true);
    setCell('tloss', ep.tLoss, prev?.tLoss, fx4, false);
    setCell('vloss', ep.vLoss, prev?.vLoss, fx4, false);
  }

  /* ═══════════════════════════════════════════════════════════
     OVERFIT ALERT
  ═══════════════════════════════════════════════════════════ */
  function showOverfitAlert(ep) {
    const el = document.getElementById('ml-overfit-alert');
    const msg = document.getElementById('ml-overfit-msg');
    if (!el) return;
    if (msg) msg.textContent =
      `Overfitting @ epoch ${ep.epoch} — val_loss gap: ${(ep.vLoss - ep.tLoss).toFixed(3)} — consider early stop`;
    el.classList.add('visible');
    setTimeout(() => el.classList.remove('visible'), 8000);
  }

  function hideOverfitAlert() {
    const el = document.getElementById('ml-overfit-alert');
    if (el) el.classList.remove('visible');
  }

  /* ═══════════════════════════════════════════════════════════
     RUN COMPARISON
  ═══════════════════════════════════════════════════════════ */
  function saveRun() {
    const final = State.data[State.data.length - 1];
    State.runHistory.unshift({ data: State.data, finalAcc: final.vAcc, finalLoss: final.vLoss });
    if (State.runHistory.length > 3) State.runHistory.pop();
    renderComparison();
  }

  function renderComparison() {
    // Sort by best acc
    const sorted = [...State.runHistory].sort((a, b) => b.finalAcc - a.finalAcc);
    const roles  = ['best', 'current', 'prev'];
    sorted.forEach((run, i) => {
      const acc  = document.getElementById(`ml-cmp-acc-${i}`);
      if (acc)  { acc.textContent = `${(run.finalAcc * 100).toFixed(1)}%`; acc.className = `ml-compare-acc ${roles[i]}`; }
      drawMiniChart(`ml-cmp-canvas-${i}`, run.data.map(d => d.vAcc), roles[i]);
    });
    // Blank out unused slots
    for (let i = sorted.length; i < 3; i++) {
      const acc = document.getElementById(`ml-cmp-acc-${i}`);
      if (acc)  acc.textContent = '—';
    }
  }

  function drawMiniChart(id, values, role) {
    const el = document.getElementById(id);
    if (!el) return;
    el.width  = el.offsetWidth  * (window.devicePixelRatio || 1);
    el.height = el.offsetHeight * (window.devicePixelRatio || 1);
    const ctx = el.getContext('2d');
    const W   = el.width, H = el.height;
    const PAD = 4 * (window.devicePixelRatio || 1);
    const mn  = Math.min(...values) - 0.02;
    const mx  = Math.max(...values) + 0.02;
    const toX = (i)  => PAD + (i / (values.length - 1)) * (W - PAD * 2);
    const toY = (v)  => PAD + (1 - (v - mn) / (mx - mn)) * (H - PAD * 2);
    const color = role === 'best' ? '#00ff9d' : role === 'current' ? '#00c8ff' : '#a78bfa';
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = color;
    ctx.lineWidth   = 1.5 * (window.devicePixelRatio || 1);
    ctx.shadowColor = color; ctx.shadowBlur = 4;
    ctx.beginPath();
    values.forEach((v, i) => i === 0 ? ctx.moveTo(toX(i), toY(v)) : ctx.lineTo(toX(i), toY(v)));
    ctx.stroke();
  }

  /* ═══════════════════════════════════════════════════════════
     UI HELPERS
  ═══════════════════════════════════════════════════════════ */
  function setStatusBadge(status) {
    const el = document.getElementById('ml-status-badge');
    if (!el) return;
    el.className = `ml-status-badge ${status}`;
    el.textContent = { training: 'TRAINING', paused: 'PAUSED', done: 'DONE' }[status] || status.toUpperCase();
  }

  function formatTime(sec) {
    if (!isFinite(sec) || sec < 0) return '—';
    if (sec < 60) return `${Math.round(sec)}s`;
    return `${Math.floor(sec/60)}m ${Math.round(sec%60)}s`;
  }

  function togglePanel() {
    const p = document.getElementById('ml-sim-panel');
    if (!p) return;
    p.classList.toggle('open');
    // Resize canvases after display
    if (p.classList.contains('open')) {
      setTimeout(() => {
        ['ml-chart-acc','ml-chart-loss'].forEach(id => {
          const el = document.getElementById(id);
          if (el) el._sized = false;
        });
      }, 50);
    }
  }

  /* ═══════════════════════════════════════════════════════════
     EVENT BUS HOOKS
  ═══════════════════════════════════════════════════════════ */
  function hookEventBus() {
    if (!window.KoreEventBus) return;
    window.KoreEventBus.on('MODEL_START', () => {
      // Trigger new training run when AI core fires MODEL_START
      newRun();
      const p = document.getElementById('ml-sim-panel');
      if (p && !p.classList.contains('open')) p.classList.add('open');
    });
  }

  /* ═══════════════════════════════════════════════════════════
     PUBLIC API
  ═══════════════════════════════════════════════════════════ */
  window.KoreMLSim = {
    toggle:   togglePanel,
    newRun:   newRun,
    play:     play,
    pause:    pause,
    stop:     stop,
    getState: () => ({ ...State }),
  };

  /* ═══════════════════════════════════════════════════════════
     INIT
  ═══════════════════════════════════════════════════════════ */
  function init() {
    injectStyles();
    buildPanel();
    // Hook event bus with slight delay (ai-core might not be loaded yet)
    setTimeout(hookEventBus, 500);

    // Show welcome toast via ai-core if present
    setTimeout(() => {
      if (window.KoreAICore) {
        window.KoreAICore.log('info', 'ML Training Simulator online — click 📈 to open');
      }
    }, 3000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 150);
  }

})();
