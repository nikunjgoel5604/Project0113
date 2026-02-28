// =====================================================
//  script.js  — Code Panel + Simulation ONLY
//  All render/upload logic is in index.html inline script
// =====================================================

// ── Chart globals (used by index.html inline functions) ──
let histChart    = null;
let heatmapChart = null;
let missingChart = null;
let mainChart    = null;
let corrChart    = null;
let globalData   = null;
let activeChartType = 'bar';


// =====================================================
//  DRAG AND DROP  (file zone only — no upload trigger)
// =====================================================
const dropZone = document.getElementById('dropZone');

if (dropZone) {
    dropZone.addEventListener('dragover', e => {
        e.preventDefault();
        dropZone.classList.add('drag-over');
    });

    dropZone.addEventListener('dragleave', () => {
        dropZone.classList.remove('drag-over');
    });

    dropZone.addEventListener('drop', e => {
        e.preventDefault();
        dropZone.classList.remove('drag-over');
        const f = e.dataTransfer.files[0];
        if (f) {
            const fi = document.getElementById('fileInput');
            if (fi) {
                // Use DataTransfer to set files
                const dt = new DataTransfer();
                dt.items.add(f);
                fi.files = dt.files;
            }
            const nameEl = document.getElementById('fileName');
            if (nameEl) nameEl.textContent = '→ ' + f.name;
        }
    });
}


// =====================================================
//  CODE PANEL OPEN / CLOSE
// =====================================================
function openCodePanel() {
    const shell = document.querySelector('.shell');
    const fab   = document.getElementById('simFab');
    if (shell) shell.classList.add('panel-open');
    if (fab)   fab.classList.add('hidden');
}

function closeCodePanel() {
    const shell = document.querySelector('.shell');
    const fab   = document.getElementById('simFab');
    if (shell) shell.classList.remove('panel-open');
    if (fab)   fab.classList.remove('hidden');
    const simWrap = document.getElementById('simBtnWrap');
    if (simWrap) simWrap.style.display = 'flex';
}


// =====================================================
//  LIVE CODE SIMULATION  (demo animation)
// =====================================================
let _simInterval = null;

function triggerLiveCodeSim() {
    const simWrap   = document.getElementById('simBtnWrap');
    const contentEl = document.getElementById('codePanelContent');
    if (!contentEl) return;

    if (_simInterval) clearInterval(_simInterval);
    if (simWrap) simWrap.style.display = 'none';
    contentEl.innerHTML = '';

    const script = [
        { text: '# ═══════════════════════════════════', cls: 'dim' },
        { text: '#  EDA PIPELINE  v4.0', cls: 'dim' },
        { text: '# ═══════════════════════════════════', cls: 'dim' },
        { text: '', cls: '' },
        { text: 'import pandas as pd', cls: 'keyword' },
        { text: 'import numpy as np', cls: 'keyword' },
        { text: 'from sklearn.impute import SimpleImputer', cls: 'keyword' },
        { text: 'import warnings; warnings.filterwarnings("ignore")', cls: 'dim' },
        { text: '', cls: '' },
        { text: '# ── STEP 1: LOAD DATASET ──', cls: 'section-title' },
        { text: 'df = pd.read_csv("dataset.csv")', cls: 'value' },
        { text: '→  Shape: (15,420 × 18)', cls: 'success' },
        { text: '→  int64: 7  float64: 4  object: 7', cls: 'value' },
        { text: '', cls: '' },
        { text: '# ── STEP 2: DATE DETECTION ──', cls: 'section-title' },
        { text: '→  Detected: ["order_date", "ship_date"]', cls: 'success' },
        { text: '', cls: '' },
        { text: '# ── STEP 3: MISSING VALUES ──', cls: 'section-title' },
        { text: '→  postal_code:  11  (0.07%)', cls: 'warn' },
        { text: '→  profit:       3   (0.02%)', cls: 'warn' },
        { text: 'df["profit"].fillna(mean=28.66)', cls: 'value' },
        { text: '→  Filled 3 rows  ✔', cls: 'success' },
        { text: '', cls: '' },
        { text: '# ── STEP 4: DUPLICATES ──', cls: 'section-title' },
        { text: '→  Duplicate rows: 0  ✔ Clean', cls: 'success' },
        { text: '', cls: '' },
        { text: '# ── STEP 5: DESCRIPTIVE STATS ──', cls: 'section-title' },
        { text: '→  sales  | mean=229.86 std=623.25', cls: 'value' },
        { text: '→  profit | mean=28.66  std=234.26', cls: 'value' },
        { text: '', cls: '' },
        { text: '# ── STEP 6: OUTLIER DETECTION ──', cls: 'section-title' },
        { text: '→  sales  : 1,849 outliers  ⚠', cls: 'warn' },
        { text: '→  profit : 2,134 outliers  ⚠', cls: 'warn' },
        { text: '', cls: '' },
        { text: '# ── STEP 7: VALUE COUNTS ──', cls: 'section-title' },
        { text: '→  segment: Consumer(51%) Corp(30%)', cls: 'value' },
        { text: '→  region : West(32%) East(28%)', cls: 'value' },
        { text: '', cls: '' },
        { text: '# ── STEP 8: HISTOGRAMS ──', cls: 'section-title' },
        { text: '→  sales histogram → 20 bins ✔', cls: 'success' },
        { text: '→  profit histogram → 20 bins ✔', cls: 'success' },
        { text: '', cls: '' },
        { text: '# ── STEP 9: CORRELATION ──', cls: 'section-title' },
        { text: '→  sales ↔ profit : 0.48 (moderate)', cls: 'value' },
        { text: '', cls: '' },
        { text: '# ── STEP 10: SKEWNESS ──', cls: 'section-title' },
        { text: '→  sales  : skew=11.38 (right skewed ⚠)', cls: 'warn' },
        { text: '→  profit : skew=-3.84 (left skewed ⚠)', cls: 'warn' },
        { text: '', cls: '' },
        { text: '# ── STEP 11: CARDINALITY ──', cls: 'section-title' },
        { text: '→  order_id : 9,994  (Likely ID)', cls: 'warn' },
        { text: '→  category : 3      (Low ✔)', cls: 'success' },
        { text: '', cls: '' },
        { text: '# ── STEP 12-17: RENDERING ──', cls: 'section-title' },
        { text: '→  Quality gauge      ✔', cls: 'success' },
        { text: '→  Histogram gallery  ✔', cls: 'success' },
        { text: '→  Boxplot gallery    ✔', cls: 'success' },
        { text: '→  Scatter pairs      ✔', cls: 'success' },
        { text: '→  Correlation matrix ✔', cls: 'success' },
        { text: '', cls: '' },
        { text: '# ════════════════════════════════════', cls: 'dim' },
        { text: '✅  EDA COMPLETE — 17 steps passed', cls: 'success' },
        { text: '📊  All charts & dashboard ready!', cls: 'success' },
        { text: '# ════════════════════════════════════', cls: 'dim' },
    ];

    let i = 0;
    const delays = {
        'dim': 60, '': 40, 'keyword': 120, 'value': 130,
        'success': 150, 'warn': 130, 'section-title': 180
    };

    function typeNextLine() {
        if (i >= script.length) {
            setTimeout(() => { if (simWrap) simWrap.style.display = 'flex'; }, 1200);
            return;
        }
        const item = script[i];
        const line = document.createElement('div');
        line.className = 'code-line' + (item.cls ? ' ' + item.cls : '');
        line.textContent = item.text;
        contentEl.appendChild(line);
        contentEl.scrollTop = contentEl.scrollHeight;
        i++;
        setTimeout(typeNextLine, delays[item.cls] ?? 110);
    }

    typeNextLine();
}


// =====================================================
//  GENERATE COLORS  (shared helper)
// =====================================================
function generateColors(n) {
    const palette = [
        'rgba(0,229,255,0.7)',   'rgba(124,77,255,0.7)', 'rgba(255,107,53,0.7)',
        'rgba(0,230,118,0.7)',   'rgba(255,215,64,0.7)', 'rgba(255,82,82,0.7)',
        'rgba(64,196,255,0.7)',  'rgba(197,17,98,0.7)',  'rgba(0,191,165,0.7)',
        'rgba(255,171,64,0.7)'
    ];
    const out = [];
    for (let i = 0; i < n; i++) out.push(palette[i % palette.length]);
    return out;
}


// =====================================================
//  BUILD CHART OPTIONS  (shared helper)
// =====================================================
function buildChartOptions(title) {
    const base = {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
            legend: { labels: { color: '#7986a3', font: { size: 12 } } },
            title: {
                display: !!title,
                text: title,
                color: '#e8eaf6',
                font: { size: 13 }
            }
        },
        scales: {
            x: {
                ticks: { color: '#7986a3', font: { size: 11 }, maxRotation: 45 },
                grid:  { color: 'rgba(37,45,61,0.6)' }
            },
            y: {
                ticks: { color: '#7986a3', font: { size: 11 } },
                grid:  { color: 'rgba(37,45,61,0.6)' }
            }
        },
        animation: { duration: 600, easing: 'easeOutQuart' }
    };
    return base;
}
