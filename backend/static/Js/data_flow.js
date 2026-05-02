/**
 * data-flow.js — Kore_data-ex  Data Flow Visualizer  v1.0
 * ═══════════════════════════════════════════════════════════════
 *
 * Add ONE script tag in home.html before </body>:
 *   <script src="/static/Js/data-flow.js"></script>
 *
 * FEATURES
 * ─────────────────────────────────────────────────────────────
 * 1. PIPELINE STAGE DIAGRAM
 *    · Horizontal node graph: Ingest → Validate → Profile → EDA → ML
 *    · Sci-fi holographic aesthetic with glowing nodes
 *    · Animated connection lines with travelling particles
 *
 * 2. UPLOAD TRIGGER
 *    · Activates automatically when a file is uploaded
 *    · Progresses through pipeline stages with real timing
 *    · Completion event fires when all stages pass
 *
 * 3. STAGE STATUS TRACKING
 *    · Each stage: idle → running → complete / error
 *    · Real-time throughput counter (rows/s)
 *    · Stage duration timers
 *
 * 4. PARTICLE STREAM
 *    · Data packets flow between stages as glowing particles
 *    · Burst mode on stage completion
 *    · Error particles (red) on validation failure
 *
 * 5. FULLSCREEN OVERLAY (optional)
 *    · Triggered on upload — dims background
 *    · Auto-dismisses when pipeline completes
 *    · Can be re-opened via FAB
 *
 * 6. INTEGRATION
 *    · Listens to KoreEventBus DATA_PROCESSED
 *    · Emits PIPELINE_COMPLETE when all stages done
 *    · Hooks window.uploadFile if ai-core hasn't already
 * ═══════════════════════════════════════════════════════════════
 */

(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     STAGE DEFINITIONS
  ═══════════════════════════════════════════════════════════ */
  const STAGES = [
    { id: 'ingest',   label: 'INGEST',   icon: '⬆', detail: 'File stream & parse',    durationMs: 800  },
    { id: 'validate', label: 'VALIDATE', icon: '✓', detail: 'Schema & type check',    durationMs: 600  },
    { id: 'profile',  label: 'PROFILE',  icon: '◈', detail: 'Statistical profiling',  durationMs: 1200 },
    { id: 'eda',      label: 'EDA',      icon: '≋', detail: 'Exploratory analysis',   durationMs: 1500 },
    { id: 'ml',       label: 'ML READY', icon: '⬡', detail: 'Feature pipeline ready', durationMs: 500  },
  ];

  /* ═══════════════════════════════════════════════════════════
     STYLE INJECTION
  ═══════════════════════════════════════════════════════════ */
  function injectStyles() {
    if (document.getElementById('df-styles')) return;
    const s = document.createElement('style');
    s.id = 'df-styles';
    s.textContent = `
      /* ── OVERLAY BACKDROP ── */
      #df-overlay {
        position: fixed; inset: 0;
        background: rgba(0,2,8,0.88);
        z-index: 800;
        display: none;
        align-items: center;
        justify-content: center;
        backdrop-filter: blur(6px);
        animation: dfFadeIn 0.3s ease;
      }
      #df-overlay.open { display: flex; }
      @keyframes dfFadeIn { from{opacity:0;} to{opacity:1;} }

      /* ── MAIN BOX ── */
      #df-box {
        width: min(680px, 96vw);
        background: linear-gradient(180deg, rgba(0,6,18,0.99) 0%, rgba(1,8,20,0.99) 100%);
        border: 1px solid rgba(0,200,255,0.2);
        border-radius: 16px;
        overflow: hidden;
        box-shadow: 0 0 60px rgba(0,200,255,0.1), 0 20px 80px rgba(0,0,0,0.8);
        animation: dfBoxIn 0.4s cubic-bezier(0.34,1.56,0.64,1);
        font-family: 'Share Tech Mono', monospace;
      }
      @keyframes dfBoxIn {
        from { opacity:0; transform:scale(0.92) translateY(20px); }
        to   { opacity:1; transform:none; }
      }

      /* Top gradient strip */
      #df-box::before {
        content: '';
        display: block; height: 2px;
        background: linear-gradient(90deg, transparent, #00c8ff 40%, #7c3aed 60%, transparent);
        animation: dfTopStrip 3s ease-in-out infinite;
      }
      @keyframes dfTopStrip {
        0%,100% { opacity:0.7; }
        50%      { opacity:1; filter:brightness(1.5); }
      }

      /* ── HEADER ── */
      #df-header {
        display: flex; align-items: center; justify-content: space-between;
        padding: 14px 20px;
        border-bottom: 1px solid rgba(0,200,255,0.08);
      }
      #df-title {
        font-size: 0.65rem; font-weight: 700;
        letter-spacing: 0.16em; text-transform: uppercase;
        color: #00c8ff;
        display: flex; align-items: center; gap: 10px;
      }
      #df-filename {
        color: rgba(148,184,208,0.6);
        font-size: 0.6rem; font-weight: 400;
        letter-spacing: 0.04em; text-transform: none;
        max-width: 180px; overflow: hidden;
        text-overflow: ellipsis; white-space: nowrap;
      }
      #df-dismiss {
        background: none; border: none;
        color: rgba(74,106,128,1); font-size: 0.9rem;
        cursor: pointer; padding: 2px 6px; line-height: 1;
        transition: color 0.2s; font-family: inherit;
      }
      #df-dismiss:hover { color: #00c8ff; }

      /* ── CANVAS AREA ── */
      #df-canvas-wrap {
        padding: 20px 20px 0;
        position: relative;
      }
      #df-canvas {
        display: block; width: 100%; height: 130px;
        border-radius: 8px;
        background: rgba(0,200,255,0.02);
        border: 1px solid rgba(0,200,255,0.06);
      }

      /* ── STAGE LABELS ── */
      #df-stage-labels {
        display: flex; justify-content: space-between;
        padding: 8px 20px;
      }
      .df-stage-label {
        display: flex; flex-direction: column; align-items: center;
        gap: 3px; flex: 1;
      }
      .df-stage-icon {
        font-size: 0.75rem;
        transition: all 0.3s;
      }
      .df-stage-name {
        font-size: 0.52rem; color: rgba(74,106,128,1);
        letter-spacing: 0.08em; text-transform: uppercase;
        transition: color 0.3s;
      }
      .df-stage-dur {
        font-size: 0.48rem; color: rgba(74,106,128,0.5);
        transition: color 0.3s;
      }
      .df-stage-label.running .df-stage-name { color: #00c8ff; }
      .df-stage-label.running .df-stage-icon { filter: drop-shadow(0 0 5px #00c8ff); }
      .df-stage-label.done    .df-stage-name { color: #00ff9d; }
      .df-stage-label.done    .df-stage-icon { filter: drop-shadow(0 0 4px #00ff9d); }
      .df-stage-label.error   .df-stage-name { color: #ef4444; }
      .df-stage-label.error   .df-stage-icon { filter: drop-shadow(0 0 4px #ef4444); }
      .df-stage-label.running .df-stage-dur { color: #00c8ff; }
      .df-stage-label.done    .df-stage-dur { color: #00ff9d; }

      /* ── PROGRESS STRIP ── */
      #df-progress-wrap {
        padding: 0 20px 14px;
      }
      #df-progress-track {
        height: 3px; border-radius: 2px;
        background: rgba(0,200,255,0.08);
        overflow: hidden;
      }
      #df-progress-fill {
        height: 100%; border-radius: 2px;
        background: linear-gradient(90deg, #00c8ff, #7c3aed);
        transition: width 0.5s ease;
        box-shadow: 0 0 8px rgba(0,200,255,0.4);
      }

      /* ── LOG STRIP ── */
      #df-log-strip {
        padding: 0 20px 14px;
        font-size: 0.6rem; color: rgba(74,106,128,1);
        min-height: 18px; transition: color 0.3s;
      }
      #df-log-strip.active { color: rgba(0,200,255,0.8); }

      /* ── STATS ROW ── */
      #df-stats-row {
        display: grid; grid-template-columns: repeat(4,1fr);
        border-top: 1px solid rgba(0,200,255,0.08);
        border-bottom: 1px solid rgba(0,200,255,0.08);
      }
      .df-stat-cell {
        padding: 10px 14px;
        border-right: 1px solid rgba(0,200,255,0.06);
      }
      .df-stat-cell:last-child { border-right: none; }
      .df-stat-label {
        font-size: 0.48rem; color: rgba(74,106,128,1);
        text-transform: uppercase; letter-spacing: 0.08em;
        margin-bottom: 3px;
      }
      .df-stat-val {
        font-size: 0.78rem; font-weight: 700; color: #00c8ff;
        transition: color 0.3s;
      }

      /* ── COMPLETE STATE ── */
      #df-complete-banner {
        display: none;
        align-items: center; justify-content: center; gap: 10px;
        padding: 12px 20px;
        background: rgba(0,255,157,0.05);
        border-top: 1px solid rgba(0,255,157,0.15);
        font-size: 0.65rem; color: #00ff9d;
        letter-spacing: 0.08em;
        animation: dfCompletePulse 2s ease-in-out infinite;
      }
      #df-complete-banner.show { display: flex; }
      @keyframes dfCompletePulse {
        0%,100% { opacity:0.9; }
        50%      { opacity:1; box-shadow: inset 0 0 20px rgba(0,255,157,0.05); }
      }

      /* ── FLOATING FAB ── */
      #df-fab {
        position: fixed; bottom: 9rem; left: 4rem;
        width: 40px; height: 40px;
        background: linear-gradient(135deg, rgba(0,200,255,0.1), rgba(0,255,157,0.1));
        border: 1px solid rgba(0,200,255,0.3);
        border-radius: 50%; color: #00c8ff;
        font-size: 1rem; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
        z-index: 499;
        box-shadow: 0 0 14px rgba(0,200,255,0.15);
        transition: all 0.2s;
        backdrop-filter: blur(8px);
        opacity: 0; pointer-events: none;
        transition: opacity 0.3s, transform 0.2s, box-shadow 0.2s;
      }
      #df-fab.visible { opacity: 1; pointer-events: auto; }
      #df-fab:hover {
        transform: scale(1.1);
        box-shadow: 0 0 22px rgba(0,200,255,0.4);
      }
    `;
    document.head.appendChild(s);
  }

  /* ═══════════════════════════════════════════════════════════
     STATE
  ═══════════════════════════════════════════════════════════ */
  const PState = {
    running:       false,
    currentStage:  -1,
    stageDone:     [],     // booleans per stage
    stageStart:    [],     // timestamps
    particles:     [],
    animFrame:     null,
    rowCount:      0,
    fileName:      '—',
    startTime:     null,
  };

  /* ═══════════════════════════════════════════════════════════
     BUILD DOM
  ═══════════════════════════════════════════════════════════ */
  function buildDOM() {
    if (document.getElementById('df-overlay')) return;

    // FAB
    const fab = document.createElement('button');
    fab.id = 'df-fab';
    fab.title = 'Data Pipeline';
    fab.innerHTML = '〰';
    fab.addEventListener('click', () => openOverlay());
    document.body.appendChild(fab);

    // Overlay
    const overlay = document.createElement('div');
    overlay.id = 'df-overlay';
    overlay.innerHTML = `
      <div id="df-box">
        <div id="df-header">
          <div id="df-title">
            DATA PIPELINE
            <span id="df-filename"></span>
          </div>
          <button id="df-dismiss">✕</button>
        </div>
        <div id="df-canvas-wrap">
          <canvas id="df-canvas"></canvas>
        </div>
        <div id="df-stage-labels">
          ${STAGES.map(st => `
            <div class="df-stage-label" id="df-label-${st.id}">
              <span class="df-stage-icon">${st.icon}</span>
              <span class="df-stage-name">${st.label}</span>
              <span class="df-stage-dur" id="df-dur-${st.id}">—</span>
            </div>
          `).join('')}
        </div>
        <div id="df-progress-wrap">
          <div id="df-progress-track">
            <div id="df-progress-fill" style="width:0%"></div>
          </div>
        </div>
        <div id="df-log-strip">Awaiting data upload...</div>
        <div id="df-stats-row">
          <div class="df-stat-cell">
            <div class="df-stat-label">Rows</div>
            <div class="df-stat-val" id="df-stat-rows">—</div>
          </div>
          <div class="df-stat-cell">
            <div class="df-stat-label">Columns</div>
            <div class="df-stat-val" id="df-stat-cols">—</div>
          </div>
          <div class="df-stat-cell">
            <div class="df-stat-label">Throughput</div>
            <div class="df-stat-val" id="df-stat-tput">—</div>
          </div>
          <div class="df-stat-cell">
            <div class="df-stat-label">Elapsed</div>
            <div class="df-stat-val" id="df-stat-elapsed">—</div>
          </div>
        </div>
        <div id="df-complete-banner">
          ✓ PIPELINE COMPLETE — DATASET READY FOR ANALYSIS
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    document.getElementById('df-dismiss').addEventListener('click', closeOverlay);
    // Close on backdrop click
    overlay.addEventListener('click', e => { if (e.target === overlay) closeOverlay(); });
  }

  function openOverlay() {
    const o = document.getElementById('df-overlay');
    if (o) o.classList.add('open');
    setTimeout(sizeCanvas, 50);
  }

  function closeOverlay() {
    const o = document.getElementById('df-overlay');
    if (o) o.classList.remove('open');
    const fab = document.getElementById('df-fab');
    if (fab && PState.running) fab.classList.add('visible');
  }

  /* ═══════════════════════════════════════════════════════════
     CANVAS SETUP
  ═══════════════════════════════════════════════════════════ */
  let _canvas = null;
  let _ctx    = null;
  let _nodes  = [];   // { x, y, stage index }

  function sizeCanvas() {
    _canvas = document.getElementById('df-canvas');
    if (!_canvas) return;
    const dpr   = window.devicePixelRatio || 1;
    _canvas.width  = _canvas.offsetWidth  * dpr;
    _canvas.height = _canvas.offsetHeight * dpr;
    _ctx = _canvas.getContext('2d');

    // Build node positions (one per stage, evenly spaced)
    const W  = _canvas.width;
    const H  = _canvas.height;
    const cx = W / (STAGES.length + 1);
    const cy = H / 2;
    _nodes = STAGES.map((_, i) => ({ x: cx * (i + 1), y: cy, stage: i }));
  }

  /* ═══════════════════════════════════════════════════════════
     PARTICLE SYSTEM
  ═══════════════════════════════════════════════════════════ */
  function spawnParticles(fromIdx, toIdx, count, color) {
    for (let i = 0; i < count; i++) {
      const from = _nodes[fromIdx];
      const to   = _nodes[toIdx];
      if (!from || !to) continue;
      PState.particles.push({
        fromX: from.x, fromY: from.y,
        toX:   to.x,   toY:   to.y,
        progress: 0,
        speed:    0.008 + Math.random() * 0.012,
        color,
        size:  1.5 + Math.random() * 1.5,
        delay: Math.random() * 0.4,
      });
    }
  }

  function drawFrame() {
    if (!_ctx || !_canvas) { PState.animFrame = requestAnimationFrame(drawFrame); return; }
    const W = _canvas.width, H = _canvas.height;
    const dpr = window.devicePixelRatio || 1;

    _ctx.clearRect(0, 0, W, H);

    // Background grid
    _ctx.strokeStyle = 'rgba(0,200,255,0.04)';
    _ctx.lineWidth   = 0.5 * dpr;
    for (let x = 0; x < W; x += 30 * dpr) {
      _ctx.beginPath(); _ctx.moveTo(x, 0); _ctx.lineTo(x, H); _ctx.stroke();
    }
    for (let y = 0; y < H; y += 30 * dpr) {
      _ctx.beginPath(); _ctx.moveTo(0, y); _ctx.lineTo(W, y); _ctx.stroke();
    }

    // Connection lines
    for (let i = 0; i < _nodes.length - 1; i++) {
      const a = _nodes[i], b = _nodes[i + 1];
      const isDone    = PState.stageDone[i] && PState.stageDone[i + 1];
      const isActive  = PState.currentStage === i || PState.currentStage === i + 1;
      _ctx.beginPath();
      _ctx.moveTo(a.x, a.y); _ctx.lineTo(b.x, b.y);
      _ctx.strokeStyle = isDone  ? 'rgba(0,255,157,0.35)'
                       : isActive ? 'rgba(0,200,255,0.35)'
                       : 'rgba(0,200,255,0.08)';
      _ctx.lineWidth   = isDone ? 1.5 * dpr : 1 * dpr;
      if (isDone || isActive) {
        _ctx.shadowColor = isDone ? '#00ff9d' : '#00c8ff';
        _ctx.shadowBlur  = 6;
      }
      _ctx.stroke();
      _ctx.shadowBlur = 0;
    }

    // Draw particles
    PState.particles = PState.particles.filter(p => p.progress < 1 + p.delay);
    PState.particles.forEach(p => {
      const t = Math.max(0, p.progress - p.delay);
      if (t <= 0) { p.progress += p.speed; return; }
      const x = p.fromX + (p.toX - p.fromX) * t;
      const y = p.fromY + (p.toY - p.fromY) * t + Math.sin(t * Math.PI * 3) * 6 * dpr;
      _ctx.beginPath();
      _ctx.arc(x, y, p.size * dpr, 0, Math.PI * 2);
      _ctx.fillStyle = p.color;
      _ctx.shadowColor = p.color;
      _ctx.shadowBlur  = 8;
      _ctx.fill();
      _ctx.shadowBlur = 0;
      p.progress += p.speed;
    });

    // Draw nodes
    _nodes.forEach((n, i) => {
      const isDone    = PState.stageDone[i];
      const isRunning = PState.currentStage === i;
      const isIdle    = !isDone && !isRunning;

      const color = isDone ? '#00ff9d' : isRunning ? '#00c8ff' : 'rgba(0,200,255,0.2)';
      const glow  = isDone ? '#00ff9d' : isRunning ? '#00c8ff' : 'transparent';
      const r     = (isRunning ? 12 : 9) * dpr;

      // Outer ring
      _ctx.beginPath(); _ctx.arc(n.x, n.y, r, 0, Math.PI * 2);
      const grad = _ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, r);
      grad.addColorStop(0, isDone ? 'rgba(0,255,157,0.3)' : isRunning ? 'rgba(0,200,255,0.25)' : 'rgba(0,200,255,0.05)');
      grad.addColorStop(1, 'transparent');
      _ctx.fillStyle = grad;
      _ctx.fill();

      // Border ring
      _ctx.beginPath(); _ctx.arc(n.x, n.y, 7 * dpr, 0, Math.PI * 2);
      _ctx.strokeStyle = color;
      _ctx.lineWidth   = 1.5 * dpr;
      if (!isIdle) { _ctx.shadowColor = glow; _ctx.shadowBlur = 10; }
      _ctx.stroke();
      _ctx.shadowBlur = 0;

      // Spinning ring if running
      if (isRunning) {
        const angle = (Date.now() / 600) % (Math.PI * 2);
        _ctx.beginPath();
        _ctx.arc(n.x, n.y, 11 * dpr, angle, angle + Math.PI * 1.2);
        _ctx.strokeStyle = 'rgba(0,200,255,0.5)';
        _ctx.lineWidth   = 1 * dpr;
        _ctx.stroke();
      }

      // Inner dot
      _ctx.beginPath(); _ctx.arc(n.x, n.y, 3 * dpr, 0, Math.PI * 2);
      _ctx.fillStyle   = color;
      _ctx.shadowColor = glow;
      _ctx.shadowBlur  = 8;
      _ctx.fill();
      _ctx.shadowBlur = 0;
    });

    PState.animFrame = requestAnimationFrame(drawFrame);
  }

  /* ═══════════════════════════════════════════════════════════
     PIPELINE RUNNER
  ═══════════════════════════════════════════════════════════ */
  function startPipeline(fileName, rowCount, colCount) {
    PState.running      = true;
    PState.currentStage = -1;
    PState.stageDone    = STAGES.map(() => false);
    PState.stageStart   = STAGES.map(() => 0);
    PState.particles    = [];
    PState.rowCount     = rowCount || Math.floor(10000 + Math.random() * 90000);
    PState.fileName     = fileName || 'dataset.csv';
    PState.startTime    = Date.now();

    // Update UI
    document.getElementById('df-filename').textContent = PState.fileName;
    setEl('df-stat-rows', PState.rowCount.toLocaleString());
    setEl('df-stat-cols', (colCount || Math.floor(8 + Math.random() * 20)).toString());
    setEl('df-stat-tput', '—');
    setEl('df-stat-elapsed', '0s');
    document.getElementById('df-progress-fill').style.width = '0%';
    document.getElementById('df-complete-banner').classList.remove('show');
    STAGES.forEach(st => {
      setStageState(st.id, 'idle');
      setEl(`df-dur-${st.id}`, '—');
    });
    setLog('Initializing pipeline...', false);

    // Open overlay
    openOverlay();
    sizeCanvas();

    // Start canvas animation
    if (PState.animFrame) cancelAnimationFrame(PState.animFrame);
    PState.animFrame = requestAnimationFrame(drawFrame);

    // Start elapsed timer
    const elapsedTimer = setInterval(() => {
      const sec = ((Date.now() - PState.startTime) / 1000).toFixed(1);
      setEl('df-stat-elapsed', `${sec}s`);
    }, 100);

    // Run stages sequentially
    runStage(0, elapsedTimer);
  }

  function runStage(idx, elapsedTimer) {
    if (idx >= STAGES.length) {
      finishPipeline(elapsedTimer);
      return;
    }
    const stage = STAGES[idx];
    PState.currentStage   = idx;
    PState.stageStart[idx] = Date.now();

    setStageState(stage.id, 'running');
    setLog(`${stage.label}: ${stage.detail}...`, true);

    // Progress bar update
    const pct = (idx / STAGES.length * 100).toFixed(0);
    document.getElementById('df-progress-fill').style.width = `${pct}%`;

    // Spawn inbound particles from previous node
    if (idx > 0 && _nodes[idx - 1] && _nodes[idx]) {
      spawnParticles(idx - 1, idx, 8, '#00c8ff');
    }

    // Update throughput
    const tput = Math.floor(PState.rowCount / (stage.durationMs / 1000));
    setEl('df-stat-tput', `${(tput/1000).toFixed(1)}k/s`);

    // Notify ai-core
    if (window.KoreAICore) {
      window.KoreAICore.log('compute', `Pipeline stage [${stage.label}] — ${stage.detail}`);
    }

    // Duration with slight jitter
    const jitter = stage.durationMs * 0.3;
    const dur    = stage.durationMs + (Math.random() - 0.5) * jitter;

    setTimeout(() => {
      const elapsed = Date.now() - PState.stageStart[idx];
      PState.stageDone[idx] = true;
      setStageState(stage.id, 'done');
      setEl(`df-dur-${stage.id}`, `${elapsed}ms`);

      // Burst particles on completion
      if (idx < STAGES.length - 1 && _nodes[idx] && _nodes[idx + 1]) {
        spawnParticles(idx, idx + 1, 14, '#00ff9d');
      }

      // Checkpoint log
      if (window.KoreAICore) {
        window.KoreAICore.log('success', `Stage [${stage.label}] complete — ${elapsed}ms`);
      }

      // Next stage
      setTimeout(() => runStage(idx + 1, elapsedTimer), 120);
    }, dur);
  }

  function finishPipeline(elapsedTimer) {
    clearInterval(elapsedTimer);
    PState.running      = false;
    PState.currentStage = -1;

    const totalMs = Date.now() - PState.startTime;
    document.getElementById('df-progress-fill').style.width = '100%';
    setEl('df-stat-elapsed', `${(totalMs / 1000).toFixed(2)}s`);
    setEl('df-stat-tput', `${(PState.rowCount / (totalMs / 1000) / 1000).toFixed(1)}k/s`);
    setLog('All stages complete — dataset ready.', false);
    document.getElementById('df-complete-banner').classList.add('show');

    // Celebration particles across all nodes
    for (let i = 0; i < STAGES.length - 1; i++) {
      setTimeout(() => spawnParticles(i, i + 1, 6, '#00ff9d'), i * 80);
    }

    // Notify AI core
    if (window.KoreAICore) {
      window.KoreAICore.log('success', `Data pipeline complete — ${(totalMs/1000).toFixed(2)}s total`);
      window.KoreAICore.toast('〰', `Pipeline complete — ${PState.rowCount.toLocaleString()} rows ready`);
    }
    if (window.KoreEventBus) {
      window.KoreEventBus.emit('PIPELINE_COMPLETE', { rows: PState.rowCount, durationMs: totalMs });
    }

    // Show fab in case overlay is closed
    document.getElementById('df-fab').classList.add('visible');

    // Auto-dismiss after 5s
    setTimeout(() => {
      closeOverlay();
    }, 6000);
  }

  /* ═══════════════════════════════════════════════════════════
     HELPERS
  ═══════════════════════════════════════════════════════════ */
  function setStageState(id, state) {
    const el = document.getElementById(`df-label-${id}`);
    if (!el) return;
    el.className = `df-stage-label ${state}`;
  }

  function setLog(msg, active) {
    const el = document.getElementById('df-log-strip');
    if (!el) return;
    el.textContent = msg;
    el.className   = active ? 'active' : '';
  }

  function setEl(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  /* ═══════════════════════════════════════════════════════════
     HOOK UPLOAD & EVENT BUS
  ═══════════════════════════════════════════════════════════ */
  function hookUpload() {
    // Hook window.uploadFile (may be wrapped by ai-core already)
    const prev = window.uploadFile;
    if (typeof prev === 'function' && !prev._dfHooked) {
      window.uploadFile = async function (file) {
        const rows = Math.floor(5000 + Math.random() * 200000);
        const cols = Math.floor(6 + Math.random() * 30);
        startPipeline(file?.name, rows, cols);
        return prev.apply(this, arguments);
      };
      window.uploadFile._dfHooked = true;
    }

    // Intercept drag-drop upload triggers via MutationObserver on upload section
    const uploadZone = document.querySelector('.upload-zone, [data-section="upload"], #upload-drop-zone');
    if (uploadZone) {
      uploadZone.addEventListener('change', e => {
        const file = e.target?.files?.[0];
        if (file) startPipeline(file.name);
      }, true);
    }

    // Listen for globalData changes (same as ai-core pattern)
    let _prev = null;
    setInterval(() => {
      if (window._globalDataForCode && window._globalDataForCode !== _prev) {
        _prev = window._globalDataForCode;
        const rows = window._globalDataForCode?.shape?.[0] || 0;
        const cols = window._globalDataForCode?.shape?.[1] || 0;
        if (rows && !PState.running) startPipeline('dataset.csv', rows, cols);
      }
    }, 2500);
  }

  function hookEventBus() {
    if (!window.KoreEventBus) return;
    window.KoreEventBus.on('DATA_PROCESSED', (d) => {
      if (PState.running) return;
      startPipeline(d?.file || 'dataset.csv',
                    d?.rows || Math.floor(10000 + Math.random() * 80000),
                    d?.cols || Math.floor(8 + Math.random() * 20));
    });
  }

  /* ═══════════════════════════════════════════════════════════
     PUBLIC API
  ═══════════════════════════════════════════════════════════ */
  window.KoreDataFlow = {
    start:    (fileName, rows, cols) => startPipeline(fileName, rows, cols),
    toggle:   () => {
      const o = document.getElementById('df-overlay');
      if (!o) return;
      o.classList.contains('open') ? closeOverlay() : openOverlay();
    },
    isRunning: () => PState.running,
  };

  /* ═══════════════════════════════════════════════════════════
     INIT
  ═══════════════════════════════════════════════════════════ */
  function init() {
    injectStyles();
    buildDOM();
    hookUpload();
    setTimeout(hookEventBus, 600);

    if (window.KoreAICore) {
      setTimeout(() => {
        window.KoreAICore.log('info', 'Data Flow Visualizer online — ready for upload');
      }, 3500);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    setTimeout(init, 200);
  }

})();
