/**
 * edit_dataset.js — Kore_data-ex  Edit Dataset Module  v1.0
 * ═══════════════════════════════════════════════════════════
 *
 * STANDALONE MODULE — zero changes to any existing file logic.
 * Drop at: backend/static/Js/edit_dataset.js
 * Add one <script> tag in home.html AFTER eda.js.
 *
 * FEATURES
 * ─────────────────────────────────────────────────────────
 * 1. Dual-panel view  (Original  ↔  Edited)
 * 2. Inline cell editing (click any cell to edit)
 * 3. Add / Delete rows
 * 4. Add / Delete / Rename columns
 * 5. Diff highlighting (changed cells glow amber)
 * 6. Dataset version selector → Original | Edited
 *    Selected version flows into all downstream pipeline steps
 * 7. Date Format Configuration Panel
 *    — ISO 8601, US, India/UK, Japan, programming, custom tokens
 * 8. NaN handling panel
 *    — Numeric: Mean / Median / Zero (user choice)
 *    — Categorical: Mode (automatic)
 * 9. Export edited dataset as CSV
 * 10. POST /dataset/select-version — tell backend which version
 *     downstream (EDA / Charts / ML) should use
 * ═══════════════════════════════════════════════════════════
 */

const EditDatasetManager = (() => {
  'use strict';

  // ── Internal state ──────────────────────────────────────────────────────
  let _originalRows   = [];
  let _editedRows     = [];
  let _headers        = [];
  let _changedCells   = new Set();   // "rowIdx|colName"
  let _deletedRows    = new Set();   // row indices
  let _activeVersion  = 'original';
  let _dateColumns    = [];
  let _numericColumns = [];
  let _catColumns     = [];
  let _renamingCol    = null;

  // ── Tiny helpers ────────────────────────────────────────────────────────
  const _esc  = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const _auth = () => ({ 'Authorization': 'Bearer ' + (localStorage.getItem('kore_token')||''), 'Content-Type': 'application/json' });
  const _clone = arr => arr.map(r => ({ ...r }));
  const _toast = (msg, type='success') => window.NotificationManager?.add(msg, type);

  // ── Bootstrap ────────────────────────────────────────────────────────────
  function init() {
    const container = document.getElementById('ed-content');
    if (!container) return;

    const d = window._globalDataForCode;
    if (!d) {
      container.innerHTML = `<div class="empty-state">
        <div class="empty-icon">✏️</div>
        <p>No dataset loaded. Please <button class="btn-link" onclick="showSection('upload')">upload a file</button> first.</p>
      </div>`;
      return;
    }

    const slices = d.dataset_slices || {};
    _originalRows   = _clone(slices.head?.['100'] || []);
    _editedRows     = _clone(_originalRows);
    _headers        = _originalRows.length
      ? Object.keys(_originalRows[0]).filter(h => h !== '_section')
      : [...(d.overview?.numeric_columns||[]), ...(d.overview?.categorical_columns||[])];
    _changedCells   = new Set();
    _deletedRows    = new Set();
    _dateColumns    = d.overview?.datetime_columns   || [];
    _numericColumns = d.overview?.numeric_columns    || [];
    _catColumns     = d.overview?.categorical_columns|| [];

    _renderPage();
  }

  // ── Page render ──────────────────────────────────────────────────────────
  function _renderPage() {
    const container = document.getElementById('ed-content');
    if (!container) return;

    container.innerHTML = `

      <!-- TOOLBAR -->
      <div class="ed-toolbar">
        <div class="ed-version-badge">
          <span style="font-size:0.72rem;color:var(--text-muted);margin-right:5px;">Active:</span>
          <span id="ed-active-lbl" style="font-weight:700;color:var(--accent);">Original</span>
        </div>
        <div style="flex:1"></div>
        <button class="btn-sm ed-btn-add" onclick="EditDatasetManager.addRow()">➕ Row</button>
        <button class="btn-sm ed-btn-add" onclick="EditDatasetManager.addColumn()">➕ Column</button>
        <button class="btn-sm btn-danger"  onclick="EditDatasetManager.deleteSelected()">🗑 Delete</button>
        <button class="btn-sm ed-btn-nan"  onclick="EditDatasetManager.openNanPanel()">⚠️ NaN</button>
        <button class="btn-sm ed-btn-date" onclick="EditDatasetManager.openDatePanel()" ${_dateColumns.length||_catColumns.length?'':'disabled style="opacity:.4"'}>📅 Dates</button>
        <button class="btn-export"          onclick="EditDatasetManager.exportCSV()">⬇ CSV</button>
        <button class="btn-sm" style="color:var(--text-muted)" onclick="EditDatasetManager.resetEdits()">↺ Reset</button>
      </div>

      <!-- VERSION SELECTOR -->
      <div class="ed-version-selector">
        <div class="ed-version-card ${_activeVersion==='original'?'active':''}" id="ed-card-original"
             onclick="EditDatasetManager.selectVersion('original')">
          <div class="ed-vc-icon">📄</div>
          <div class="ed-vc-title">Original Dataset</div>
          <div class="ed-vc-desc">Raw uploaded data — unchanged</div>
          <div class="ed-vc-rows">${_originalRows.length} rows · ${_headers.length} cols</div>
        </div>
        <div class="ed-version-card ${_activeVersion==='edited'?'active':''}" id="ed-card-edited"
             onclick="EditDatasetManager.selectVersion('edited')">
          <div class="ed-vc-icon">✏️</div>
          <div class="ed-vc-title">Edited Dataset</div>
          <div class="ed-vc-desc">Your modified version</div>
          <div class="ed-vc-rows" id="ed-edited-meta">${_editedRows.length} rows · ${_headers.length} cols</div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;">
          <button onclick="EditDatasetManager.applyVersion()" style="
              padding:10px 20px;background:var(--accent);color:#fff;border:none;
              border-radius:8px;font-family:var(--font-body);font-size:0.85rem;
              font-weight:700;cursor:pointer;min-width:140px;
              box-shadow:0 4px 12px var(--accent-glow);">
            ✅ Use <span id="ed-apply-lbl">Original</span>
          </button>
          <div style="font-size:0.7rem;color:var(--text-muted);text-align:center;max-width:140px;">
            Applies to EDA, Charts &amp; ML
          </div>
        </div>
      </div>

      <!-- DUAL PANEL -->
      <div class="ed-dual-panel">
        <div class="ed-panel">
          <div class="ed-panel-header">
            <span class="ed-panel-label original">📄 Original Dataset</span>
            <span class="ed-panel-meta">${_originalRows.length} rows</span>
          </div>
          <div class="ed-table-wrap" id="ed-orig-wrap">
            ${_readOnlyTable(_originalRows, _headers)}
          </div>
        </div>
        <div class="ed-divider">⟺</div>
        <div class="ed-panel">
          <div class="ed-panel-header">
            <span class="ed-panel-label edited">✏️ Edited Dataset</span>
            <span class="ed-panel-meta" id="ed-edit-meta">${_editedRows.length} rows · 0 edits</span>
          </div>
          <div class="ed-table-wrap" id="ed-edit-wrap">
            ${_editableTable()}
          </div>
        </div>
      </div>

      <!-- NaN PANEL -->
      <div id="ed-nan-panel" class="ed-fp" style="display:none;">
        <div class="ed-fp-hdr">
          <span>⚠️ Handle Missing Values (NaN)</span>
          <button onclick="document.getElementById('ed-nan-panel').style.display='none'">✕</button>
        </div>
        <div class="ed-fp-body">
          <div class="ed-fp-section">
            <div class="ed-fp-sec-title">🔢 Numeric Columns — Fill Strategy</div>
            ${_numericColumns.length ? _numericColumns.map(col=>`
              <div class="ed-nan-row">
                <span class="ed-nan-col">${_esc(col)}</span>
                <div class="ed-nan-btns">
                  <button class="ed-nan-btn" onclick="EditDatasetManager.fillNaN('${col.replace(/'/g,"\\'")}','mean',this)">Mean</button>
                  <button class="ed-nan-btn" onclick="EditDatasetManager.fillNaN('${col.replace(/'/g,"\\'")}','median',this)">Median</button>
                  <button class="ed-nan-btn" onclick="EditDatasetManager.fillNaN('${col.replace(/'/g,"\\'")}','zero',this)">Zero</button>
                </div>
              </div>`).join('') : '<p style="font-size:0.8rem;color:var(--text-muted)">No numeric columns.</p>'}
          </div>
          <div class="ed-fp-section" style="margin-top:1rem;">
            <div class="ed-fp-sec-title">🔤 Categorical Columns — Fill with Mode</div>
            ${_catColumns.length ? _catColumns.map(col=>`
              <div class="ed-nan-row">
                <span class="ed-nan-col">${_esc(col)}</span>
                <button class="ed-nan-btn" onclick="EditDatasetManager.fillNaN('${col.replace(/'/g,"\\'")}','mode',this)">Fill Mode</button>
              </div>`).join('') : '<p style="font-size:0.8rem;color:var(--text-muted)">No categorical columns.</p>'}
          </div>
          <div style="margin-top:1rem;display:flex;gap:8px;flex-wrap:wrap;">
            <button onclick="EditDatasetManager.fillAllNaN()" style="padding:8px 16px;background:var(--accent);color:#fff;border:none;border-radius:6px;font-size:0.82rem;font-weight:600;cursor:pointer;">
              ✅ Auto-Fill All
            </button>
            <button onclick="document.getElementById('ed-nan-panel').style.display='none'" style="padding:8px 16px;background:var(--surface-2);border:1px solid var(--border);border-radius:6px;font-size:0.82rem;color:var(--text-muted);cursor:pointer;">
              Close
            </button>
          </div>
        </div>
      </div>

      <!-- DATE PANEL -->
      <div id="ed-date-panel" class="ed-fp" style="display:none;">
        <div class="ed-fp-hdr">
          <span>📅 Date Format Configuration</span>
          <button onclick="document.getElementById('ed-date-panel').style.display='none'">✕</button>
        </div>
        <div class="ed-fp-body">
          <div style="margin-bottom:.75rem;">
            <label style="font-size:.75rem;font-weight:600;color:var(--text-muted);display:block;margin-bottom:4px;">Select Column</label>
            <select id="ed-date-col" class="select-input" style="width:100%">
              ${[..._dateColumns, ..._catColumns].map(c=>`<option value="${_esc(c)}">${_esc(c)}</option>`).join('')}
            </select>
          </div>
          <div class="ed-date-groups">
            <div class="ed-date-group">
              <div class="ed-date-group-title">🌍 ISO 8601</div>
              ${[['YYYY-MM-DD','%Y-%m-%d'],['YYYYMMDD','%Y%m%d'],['YYYY-MM-DDTHH:mm:ssZ','%Y-%m-%dT%H:%M:%SZ'],['YYYY-MM-DD HH:mm:ss','%Y-%m-%d %H:%M:%S']].map(_dBtn).join('')}
            </div>
            <div class="ed-date-group">
              <div class="ed-date-group-title">🗺️ Country</div>
              ${[['MM/DD/YYYY (US)','%m/%d/%Y'],['DD/MM/YYYY (India/UK)','%d/%m/%Y'],['DD-MM-YYYY','%d-%m-%Y'],['YYYY/MM/DD (Japan)','%Y/%m/%d'],['DD.MM.YYYY (Europe)','%d.%m.%Y']].map(_dBtn).join('')}
            </div>
            <div class="ed-date-group">
              <div class="ed-date-group-title">💻 Programming</div>
              ${[['MMM dd, yyyy','%b %d, %Y'],['dd-MMM-yyyy','%d-%b-%Y'],['MMMM dd, yyyy','%B %d, %Y'],['yyyyMMddHHmmss','%Y%m%d%H%M%S']].map(_dBtn).join('')}
            </div>
            <div class="ed-date-group">
              <div class="ed-date-group-title">⏱ Time / Special</div>
              ${[['HH:mm:ss','%H:%M:%S'],['hh:mm AM/PM','%I:%M %p'],['UNIX Timestamp','__unix__'],['RFC 1123','%a, %d %b %Y %H:%M:%S'],['Julian Date','__julian__']].map(_dBtn).join('')}
            </div>
          </div>
          <div style="margin-top:1rem;padding-top:1rem;border-top:1px solid var(--border);">
            <div class="ed-date-group-title" style="margin-bottom:.4rem;">✏️ Custom Token</div>
            <div style="font-size:.72rem;color:var(--text-muted);margin-bottom:.5rem;">
              Tokens: %Y %m %d %H %I %M %S %p %b %B %f &nbsp;|&nbsp; Example: <code style="color:var(--accent)">%d-%b-%Y %H:%M</code>
            </div>
            <div style="display:flex;gap:8px;">
              <input id="ed-custom-fmt" type="text" placeholder="%Y-%m-%d"
                     style="flex:1;padding:7px 10px;background:var(--surface-2);border:1px solid var(--border);border-radius:6px;color:var(--text);font-size:.82rem;font-family:var(--font-mono);">
              <button onclick="EditDatasetManager.applyCustomFmt()" style="padding:7px 14px;background:var(--accent);color:#fff;border:none;border-radius:6px;font-size:.82rem;font-weight:600;cursor:pointer;">Apply</button>
            </div>
          </div>
        </div>
      </div>

      <!-- RENAME MODAL -->
      <div id="ed-rename-modal" style="display:none;position:fixed;inset:0;z-index:5000;
           background:rgba(0,0,0,.6);backdrop-filter:blur(4px);
           align-items:center;justify-content:center;">
        <div style="background:var(--surface);border:1px solid var(--border);border-radius:14px;
                    padding:1.5rem;width:360px;box-shadow:var(--shadow);">
          <div style="font-family:var(--font-display);font-weight:700;font-size:.95rem;margin-bottom:1rem;">✏️ Rename Column</div>
          <input id="ed-rename-input" type="text"
                 style="width:100%;padding:10px 12px;background:var(--surface-2);border:1px solid var(--border);
                        border-radius:8px;color:var(--text);font-size:.9rem;box-sizing:border-box;"
                 placeholder="New column name"
                 onkeydown="if(event.key==='Enter') EditDatasetManager._confirmRename()">
          <div style="display:flex;gap:8px;margin-top:1rem;justify-content:flex-end;">
            <button onclick="document.getElementById('ed-rename-modal').style.display='none'"
                    style="padding:8px 16px;background:var(--surface-2);border:1px solid var(--border);
                           border-radius:6px;color:var(--text-muted);cursor:pointer;font-family:var(--font-body);">Cancel</button>
            <button onclick="EditDatasetManager._confirmRename()"
                    style="padding:8px 16px;background:var(--accent);color:#fff;border:none;
                           border-radius:6px;font-weight:600;cursor:pointer;font-family:var(--font-body);">Rename</button>
          </div>
        </div>
      </div>
    `;

    _css();
    _syncVersion();
    _updateMeta();
  }

  // ── Date button helper ───────────────────────────────────────────────────
  function _dBtn([label, fmt]) {
    return `<button class="ed-date-fmt-btn" onclick="EditDatasetManager.applyDateFmt('${fmt.replace(/'/g,"\\'")}')">
              ${_esc(label)}</button>`;
  }

  // ── Read-only table ──────────────────────────────────────────────────────
  function _readOnlyTable(rows, hdrs) {
    if (!rows.length) return '<div class="empty-state" style="padding:2rem;"><p>No data</p></div>';
    const cap = rows.slice(0, 200);
    return `
      <table class="data-table ed-tbl">
        <thead><tr>
          <th style="width:32px;color:var(--text-dim);">#</th>
          ${hdrs.map(h=>`<th>${_esc(h)}</th>`).join('')}
        </tr></thead>
        <tbody>
          ${cap.map((row,i)=>`
            <tr>
              <td style="color:var(--text-dim);font-family:var(--font-mono);font-size:.7rem;">${i+1}</td>
              ${hdrs.map(h=>`<td>${_esc(String(row[h]??''))}</td>`).join('')}
            </tr>`).join('')}
        </tbody>
      </table>
      ${rows.length>200?`<div style="padding:.5rem 1rem;font-size:.75rem;color:var(--text-muted);">Showing 200 of ${rows.length} rows</div>`:''}`;
  }

  // ── Editable table ────────────────────────────────────────────────────────
  function _editableTable() {
    const rows = _editedRows, hdrs = _headers;
    if (!rows.length && !hdrs.length) return '<div class="empty-state" style="padding:2rem;"><p>No data</p></div>';
    const cap = rows.slice(0, 200);
    return `
      <table class="data-table ed-tbl" id="ed-tbl">
        <thead><tr>
          <th style="width:32px;">
            <input type="checkbox" id="ed-chk-all" onchange="EditDatasetManager._toggleAll(this.checked)" style="cursor:pointer;">
          </th>
          ${hdrs.map(h=>`
            <th class="ed-col-hdr" data-col="${_esc(h)}">
              <div style="display:flex;align-items:center;gap:3px;min-width:80px;">
                <span>${_esc(h)}</span>
                <div style="display:flex;flex-direction:column;gap:1px;margin-left:auto;">
                  <button class="ed-col-act" title="Rename" onclick="EditDatasetManager.openRenameModal('${h.replace(/'/g,"\\'")}')">✏</button>
                  <button class="ed-col-act" style="color:var(--danger);" title="Delete column" onclick="EditDatasetManager.deleteColumn('${h.replace(/'/g,"\\'")}')">✕</button>
                </div>
              </div>
            </th>`).join('')}
        </tr></thead>
        <tbody>
          ${cap.map((row,i)=>{
            const isDel = _deletedRows.has(i);
            return `
              <tr class="ed-row${isDel?' ed-row-del':''}" data-ri="${i}" id="ed-r${i}">
                <td>
                  <input type="checkbox" class="ed-row-chk" data-ri="${i}" ${isDel?'checked':''}
                         onchange="EditDatasetManager._toggleDel(${i},this.checked)" style="cursor:pointer;" title="Mark for deletion">
                </td>
                ${hdrs.map(h=>{
                  const key     = `${i}|${h}`;
                  const changed = _changedCells.has(key);
                  const val     = String(row[h]??'');
                  const isEmpty = val===''||val.toLowerCase()==='nan'||val.toLowerCase()==='null'||val==='None';
                  return `
                    <td class="ed-cell${changed?' ed-changed':''}${isEmpty?' ed-empty':''}"
                        data-ri="${i}" data-col="${_esc(h)}"
                        onclick="EditDatasetManager._startEdit(this,${i},'${h.replace(/'/g,"\\'")}')">
                      <span class="ed-cell-txt">${_esc(val)}</span>
                    </td>`;
                }).join('')}
              </tr>`;
          }).join('')}
        </tbody>
      </table>
      ${rows.length>200?`<div style="padding:.5rem 1rem;font-size:.75rem;color:var(--text-muted);">Showing 200 of ${rows.length} rows</div>`:''}`;
  }

  // ── Cell edit ─────────────────────────────────────────────────────────────
  function _startEdit(td, ri, col) {
    if (td.querySelector('.ed-inp')) return;
    const txt    = td.querySelector('.ed-cell-txt');
    const curVal = _editedRows[ri]?.[col] ?? '';
    if (txt) txt.style.display = 'none';

    const inp = document.createElement('input');
    inp.className = 'ed-inp';
    inp.value     = String(curVal);
    td.appendChild(inp);
    inp.focus(); inp.select();

    const commit = () => {
      const nv = inp.value;
      const ov = String(_editedRows[ri]?.[col] ?? '');
      if (nv !== ov) {
        _editedRows[ri][col] = nv;
        _changedCells.add(`${ri}|${col}`);
        td.classList.add('ed-changed');
        const empty = nv===''||nv.toLowerCase()==='nan';
        td.classList.toggle('ed-empty', empty);
      }
      if (txt) { txt.textContent = nv; txt.style.display = ''; }
      if (inp.parentNode === td) td.removeChild(inp);
      _updateMeta();
    };

    inp.addEventListener('blur', commit);
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter')  { e.preventDefault(); commit(); }
      if (e.key === 'Escape') { if (txt) txt.style.display=''; if (inp.parentNode===td) td.removeChild(inp); }
    });
  }

  // ── Meta ──────────────────────────────────────────────────────────────────
  function _updateMeta() {
    const active = _editedRows.length - _deletedRows.size;
    const chg    = _changedCells.size;
    const color  = chg > 0 ? '#f59e0b' : '#10b981';
    const metaEl = document.getElementById('ed-edit-meta');
    const bigEl  = document.getElementById('ed-edited-meta');
    const txt    = `${active} rows · <span style="color:${color};">${chg} edits</span>`;
    if (metaEl) metaEl.innerHTML = txt;
    if (bigEl)  bigEl.innerHTML  = `${active} rows · ${_headers.length} cols · <span style="color:${color};">${chg} changes</span>`;
  }

  // ── Rows ──────────────────────────────────────────────────────────────────
  function addRow() {
    const empty = {};
    _headers.forEach(h => empty[h] = '');
    _editedRows.push(empty);
    const w = document.getElementById('ed-edit-wrap');
    if (w) w.innerHTML = _editableTable();
    _updateMeta();
    _toast('Empty row added', 'info');
  }

  function deleteSelected() {
    if (!_deletedRows.size) { _toast('No rows selected for deletion', 'warning'); return; }
    const indices = [..._deletedRows].sort((a,b)=>b-a);
    indices.forEach(i => _editedRows.splice(i, 1));
    _deletedRows.clear(); _changedCells.clear();
    const w = document.getElementById('ed-edit-wrap');
    if (w) w.innerHTML = _editableTable();
    _updateMeta();
    _toast(`${indices.length} row(s) deleted`, 'success');
  }

  function _toggleDel(ri, checked) {
    checked ? _deletedRows.add(ri) : _deletedRows.delete(ri);
    const row = document.getElementById(`ed-r${ri}`);
    if (row) row.classList.toggle('ed-row-del', checked);
    _updateMeta();
  }

  function _toggleAll(checked) {
    document.querySelectorAll('.ed-row-chk').forEach(cb => {
      const i = parseInt(cb.dataset.ri);
      cb.checked = checked;
      _toggleDel(i, checked);
    });
  }

  // ── Columns ───────────────────────────────────────────────────────────────
  function addColumn() {
    const name = prompt('New column name:');
    if (!name?.trim()) return;
    if (_headers.includes(name.trim())) { _toast('Column already exists', 'error'); return; }
    _headers.push(name.trim());
    _editedRows.forEach(r => r[name.trim()] = '');
    const w = document.getElementById('ed-edit-wrap');
    if (w) w.innerHTML = _editableTable();
    _updateMeta();
    _toast(`Column "${name.trim()}" added`, 'success');
  }

  function deleteColumn(col) {
    if (!confirm(`Delete column "${col}"?`)) return;
    _headers = _headers.filter(h => h !== col);
    _editedRows.forEach(r => delete r[col]);
    _changedCells = new Set([..._changedCells].filter(k => !k.endsWith(`|${col}`)));
    const we = document.getElementById('ed-edit-wrap');
    if (we) we.innerHTML = _editableTable();
    const wo = document.getElementById('ed-orig-wrap');
    if (wo) wo.innerHTML = _readOnlyTable(_originalRows, _headers);
    _updateMeta();
    _toast(`Column "${col}" deleted`, 'success');
  }

  function openRenameModal(col) {
    _renamingCol = col;
    const modal = document.getElementById('ed-rename-modal');
    const inp   = document.getElementById('ed-rename-input');
    if (inp) inp.value = col;
    if (modal) modal.style.display = 'flex';
    setTimeout(() => inp?.focus(), 50);
  }

  function _confirmRename() {
    const modal   = document.getElementById('ed-rename-modal');
    const newName = document.getElementById('ed-rename-input')?.value?.trim();
    if (!newName || !_renamingCol) return;
    if (_headers.includes(newName) && newName !== _renamingCol) { _toast('Name already exists', 'error'); return; }
    const idx = _headers.indexOf(_renamingCol);
    if (idx === -1) return;
    _headers[idx] = newName;
    _editedRows.forEach(r => { r[newName] = r[_renamingCol]; delete r[_renamingCol]; });
    _changedCells = new Set([..._changedCells].map(k => {
      const [ri, cn] = k.split('|');
      return cn === _renamingCol ? `${ri}|${newName}` : k;
    }));
    const old = _renamingCol; _renamingCol = null;
    if (modal) modal.style.display = 'none';
    const w = document.getElementById('ed-edit-wrap');
    if (w) w.innerHTML = _editableTable();
    _updateMeta();
    _toast(`"${old}" renamed to "${newName}"`, 'success');
  }

  function resetEdits() {
    if (!confirm('Reset all edits?')) return;
    _editedRows    = _clone(_originalRows);
    _headers       = _originalRows.length ? Object.keys(_originalRows[0]).filter(h=>h!=='_section') : _headers;
    _changedCells  = new Set();
    _deletedRows   = new Set();
    const we = document.getElementById('ed-edit-wrap');
    if (we) we.innerHTML = _editableTable();
    const wo = document.getElementById('ed-orig-wrap');
    if (wo) wo.innerHTML = _readOnlyTable(_originalRows, _headers);
    _updateMeta();
    _toast('All edits reset', 'info');
  }

  // ── NaN fill ──────────────────────────────────────────────────────────────
  function openNanPanel() {
    const p = document.getElementById('ed-nan-panel');
    if (p) p.style.display = p.style.display === 'none' ? 'block' : 'none';
  }

  function fillNaN(col, strategy, btn) {
    const vals = _editedRows.map(r => r[col]);
    const nums = vals.map(v => parseFloat(v)).filter(v => !isNaN(v));
    let fill = '';
    if (strategy === 'mean')   fill = nums.length ? (nums.reduce((a,b)=>a+b,0)/nums.length).toFixed(4) : '';
    else if (strategy === 'median') {
      const s = [...nums].sort((a,b)=>a-b);
      fill = s.length ? (s.length%2===0 ? ((s[s.length/2-1]+s[s.length/2])/2).toFixed(4) : s[Math.floor(s.length/2)].toFixed(4)) : '';
    } else if (strategy === 'zero') fill = '0';
    else if (strategy === 'mode') {
      const freq = {};
      vals.filter(v=>v!==null&&v!==undefined&&String(v).trim()!==''&&String(v).toLowerCase()!=='nan')
          .forEach(v => freq[v] = (freq[v]||0)+1);
      fill = Object.keys(freq).sort((a,b)=>freq[b]-freq[a])[0] || '';
    }
    let count = 0;
    _editedRows.forEach((row, i) => {
      const v = String(row[col] ?? '');
      if (v===''||v.toLowerCase()==='nan'||v.toLowerCase()==='null'||v==='None') {
        row[col] = fill; _changedCells.add(`${i}|${col}`); count++;
      }
    });
    if (btn) { btn.style.background='var(--success)'; btn.style.color='#fff'; btn.textContent=`✓ ${count} filled`; }
    const w = document.getElementById('ed-edit-wrap');
    if (w) w.innerHTML = _editableTable();
    _updateMeta();
    _toast(`${count} NaN(s) in "${col}" filled with ${strategy}`, 'success');
  }

  function fillAllNaN() {
    _numericColumns.forEach(col => {
      const nums = _editedRows.map(r=>parseFloat(r[col])).filter(v=>!isNaN(v));
      if (!nums.length) return;
      const mean = (nums.reduce((a,b)=>a+b,0)/nums.length).toFixed(4);
      _editedRows.forEach((row,i) => {
        const v = String(row[col]??'');
        if (v===''||v.toLowerCase()==='nan') { row[col]=mean; _changedCells.add(`${i}|${col}`); }
      });
    });
    _catColumns.forEach(col => {
      const freq = {};
      _editedRows.forEach(r => { const v=String(r[col]??''); if(v&&v.toLowerCase()!=='nan') freq[v]=(freq[v]||0)+1; });
      const mode = Object.keys(freq).sort((a,b)=>freq[b]-freq[a])[0]||'';
      _editedRows.forEach((row,i) => {
        const v = String(row[col]??'');
        if (v===''||v.toLowerCase()==='nan') { row[col]=mode; _changedCells.add(`${i}|${col}`); }
      });
    });
    const w = document.getElementById('ed-edit-wrap');
    if (w) w.innerHTML = _editableTable();
    _updateMeta();
    document.getElementById('ed-nan-panel').style.display = 'none';
    _toast('All NaN values auto-filled', 'success');
  }

  // ── Date format ────────────────────────────────────────────────────────────
  function openDatePanel() {
    const p = document.getElementById('ed-date-panel');
    if (p) p.style.display = p.style.display === 'none' ? 'block' : 'none';
  }

  function applyDateFmt(fmt) {
    const col = document.getElementById('ed-date-col')?.value;
    if (!col) { _toast('Select a date column first', 'error'); return; }
    let count = 0;
    _editedRows.forEach((row, i) => {
      const raw = String(row[col] ?? '');
      if (!raw || raw.toLowerCase() === 'nan') return;
      try {
        let formatted = raw;
        if (fmt === '__unix__') {
          const ts = Date.parse(raw);
          if (!isNaN(ts)) formatted = Math.floor(ts/1000).toString();
        } else if (fmt === '__julian__') {
          const d = new Date(raw);
          if (!isNaN(d)) {
            const y=d.getFullYear(),m=d.getMonth()+1,dd=d.getDate();
            const a=Math.floor((14-m)/12),yr=y+4800-a,mn=m+12*a-3;
            formatted = (dd+Math.floor((153*mn+2)/5)+365*yr+Math.floor(yr/4)-Math.floor(yr/100)+Math.floor(yr/400)-32045).toString();
          }
        } else {
          const d = new Date(raw);
          if (!isNaN(d)) formatted = _strftime(fmt, d);
        }
        if (formatted !== raw) { row[col]=formatted; _changedCells.add(`${i}|${col}`); count++; }
      } catch { /* silent */ }
    });
    const w = document.getElementById('ed-edit-wrap');
    if (w) w.innerHTML = _editableTable();
    _updateMeta();
    _toast(`${count} dates reformatted in "${col}"`, 'success');
  }

  function applyCustomFmt() {
    const fmt = document.getElementById('ed-custom-fmt')?.value?.trim();
    if (!fmt) { _toast('Enter a format token', 'error'); return; }
    applyDateFmt(fmt);
  }

  function _strftime(fmt, d) {
    const p    = (n,w=2) => String(n).padStart(w,'0');
    const mo   = ['January','February','March','April','May','June','July','August','September','October','November','December'];
    const moAb = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const dy   = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
    const dyAb = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    return fmt
      .replace('%Y', d.getFullYear())
      .replace('%y', String(d.getFullYear()).slice(-2))
      .replace('%m', p(d.getMonth()+1))
      .replace('%d', p(d.getDate()))
      .replace('%H', p(d.getHours()))
      .replace('%I', p(d.getHours()%12||12))
      .replace('%M', p(d.getMinutes()))
      .replace('%S', p(d.getSeconds()))
      .replace('%f', p(d.getMilliseconds(),3)+'000')
      .replace('%p', d.getHours()<12?'AM':'PM')
      .replace('%B', mo[d.getMonth()])
      .replace('%b', moAb[d.getMonth()])
      .replace('%A', dy[d.getDay()])
      .replace('%a', dyAb[d.getDay()])
      .replace('%Z', Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC');
  }

  // ── Version ────────────────────────────────────────────────────────────────
  function selectVersion(ver) {
    _activeVersion = ver;
    _syncVersion();
  }

  function _syncVersion() {
    const oc = document.getElementById('ed-card-original');
    const ec = document.getElementById('ed-card-edited');
    const al = document.getElementById('ed-active-lbl');
    const ap = document.getElementById('ed-apply-lbl');
    if (oc) oc.classList.toggle('active', _activeVersion==='original');
    if (ec) ec.classList.toggle('active', _activeVersion==='edited');
    const lbl = _activeVersion==='original' ? 'Original' : 'Edited';
    if (al) al.textContent = lbl;
    if (ap) ap.textContent = lbl;
  }

  async function applyVersion() {
    const versionLabel = _activeVersion === 'original' ? 'Original' : 'Edited';
    const rows         = _activeVersion === 'edited' ? _editedRows : _originalRows;

    // ── 1. Loading state on button ─────────────────────────────────────────
    const applyBtn = document.querySelector('[onclick="EditDatasetManager.applyVersion()"]');
    if (applyBtn) {
      applyBtn.disabled    = true;
      applyBtn.textContent = '⏳ Processing…';
      applyBtn.style.background = 'var(--surface-2)';
      applyBtn.style.color      = 'var(--text-muted)';
    }

    // Show a pipeline progress panel inline
    _showPipelineProgress(versionLabel);

    try {
      // ── 2. Re-run full EDA on backend with selected rows ─────────────────
      _updatePipelineStep('eda', 'running');
      let freshEDA = null;

      try {
        const res = await fetch('/dataset/edit', {
          method:  'POST',
          headers: _auth(),
          body:    JSON.stringify({ rows, columns: _headers }),
        });
        if (res.ok) {
          freshEDA = await res.json();
          // Carry over performance metadata label
          if (freshEDA && window._globalDataForCode?._performance_metrics) {
            freshEDA._performance_metrics = {
              ...window._globalDataForCode._performance_metrics,
              file_name: (window._globalDataForCode._performance_metrics?.file_name || 'dataset')
                         + (versionLabel === 'Edited' ? ' (edited)' : ''),
            };
          }
        }
      } catch { /* fallback below */ }

      // ── 3. Fallback: build minimal EDA from slice data ───────────────────
      if (!freshEDA) {
        freshEDA = _buildFallbackEDA(rows, window._globalDataForCode);
      }

      _updatePipelineStep('eda', 'done');

      // ── 4. Replace global data completely ────────────────────────────────
      _updatePipelineStep('propagate', 'running');
      window._globalDataForCode = freshEDA;

      // Also tell backend which version is active (fire-and-forget)
      fetch('/dataset/select-version', {
        method: 'POST', headers: _auth(),
        body: JSON.stringify({ version: _activeVersion, columns: _headers, rows }),
      }).catch(() => {});

      _updatePipelineStep('propagate', 'done');

      // ── 5. Re-render ALL downstream sections ─────────────────────────────
      _updatePipelineStep('render', 'running');
      _reRenderAllSections(freshEDA);
      _updatePipelineStep('render', 'done');

      // ── 6. Final UI state ─────────────────────────────────────────────────
      _syncVersion();
      setTimeout(() => _clearPipelineProgress(versionLabel), 1800);
      _toast(`✅ ${versionLabel} dataset applied — all sections updated`, 'success');

    } catch (err) {
      _clearPipelineProgress(versionLabel);
      _toast(`Pipeline error: ${err.message}`, 'error');
    } finally {
      if (applyBtn) {
        applyBtn.disabled         = false;
        applyBtn.innerHTML        = `✅ Use <span id="ed-apply-lbl">${versionLabel}</span>`;
        applyBtn.style.background = 'var(--accent)';
        applyBtn.style.color      = '#fff';
      }
    }
  }

  // ── Pipeline progress UI helpers ────────────────────────────────────────
  function _showPipelineProgress(versionLabel) {
    // Remove existing if any
    const old = document.getElementById('ed-pipeline-progress');
    if (old) old.remove();

    const steps = [
      { id: 'eda',       label: 'Running EDA pipeline on selected dataset' },
      { id: 'propagate', label: 'Propagating to all analysis modules'       },
      { id: 'render',    label: 'Re-rendering: Quality · Structure · Missing · Charts · Insights' },
    ];

    const box = document.createElement('div');
    box.id = 'ed-pipeline-progress';
    box.style.cssText = `
      background: var(--surface); border: 1px solid var(--accent);
      border-radius: 10px; padding: 1rem 1.25rem; margin-top: 1rem;
      animation: edPanelIn .22s ease;
    `;
    box.innerHTML = `
      <div style="font-size:.8rem;font-weight:700;color:var(--accent);margin-bottom:.75rem;font-family:var(--font-display);">
        ⚡ Applying ${versionLabel} Dataset to Pipeline…
      </div>
      ${steps.map(s => `
        <div id="ed-step-${s.id}" style="display:flex;align-items:center;gap:.6rem;
             padding:.35rem 0;font-size:.8rem;color:var(--text-muted);
             border-bottom:1px solid var(--border);">
          <span id="ed-step-dot-${s.id}" style="font-size:.85rem;">⏸</span>
          ${s.label}
        </div>`).join('')}
    `;

    const versionSelector = document.querySelector('.ed-version-selector');
    if (versionSelector) {
      versionSelector.insertAdjacentElement('afterend', box);
    } else {
      document.getElementById('ed-content')?.appendChild(box);
    }
  }

  function _updatePipelineStep(stepId, status) {
    const dot = document.getElementById(`ed-step-dot-${stepId}`);
    const row = document.getElementById(`ed-step-${stepId}`);
    if (!dot || !row) return;
    if (status === 'running') {
      dot.textContent    = '⟳';
      row.style.color    = 'var(--text-secondary)';
    } else if (status === 'done') {
      dot.textContent    = '✓';
      dot.style.color    = '#10b981';
      row.style.color    = '#10b981';
    }
  }

  function _clearPipelineProgress(versionLabel) {
    const box = document.getElementById('ed-pipeline-progress');
    if (box) {
      box.innerHTML = `
        <div style="display:flex;align-items:center;gap:.6rem;
                    font-size:.82rem;color:#10b981;font-weight:600;">
          ✅ ${versionLabel} dataset is now active for
          Data Quality · Structure · Missing Values · Value Counts ·
          EDA Accuracy · Charts · Correlation · Insights · ML
        </div>`;
      setTimeout(() => box.remove(), 4000);
    }
  }

  // ── Re-render all sections that have render functions ───────────────────
  function _reRenderAllSections(data) {
    // Map of section content-div id → render function name on window
    const sectionMap = [
      { containerId: 'overview-content',      fn: 'renderOverview'     },
      { containerId: 'quality-content',        fn: 'renderQuality'      },
      { containerId: 'structure-content',      fn: 'renderStructure'    },
      { containerId: 'missing-panel',          fn: 'renderMissingPanel' },
      { containerId: 'value-counts-content',   fn: 'renderValueCounts'  },
      { containerId: 'eda-accuracy-content',   fn: 'renderEDAAccuracy'  },
      { containerId: 'charts-content',         fn: 'renderCharts'       },
      { containerId: 'correlation-content',    fn: 'renderCorrelation'  },
      { containerId: 'insights-content',       fn: 'renderInsights'     },
      { containerId: 'nlp-content',            fn: 'renderNLP'          },
      { containerId: 'pivot-content',          fn: 'renderPivot'        },
    ];

    sectionMap.forEach(({ containerId, fn }) => {
      const container = document.getElementById(containerId);
      if (!container) return;

      // Only re-render if the section has been previously rendered
      // (i.e. it is NOT showing the default empty-state / "Upload a dataset" text)
      const isEmpty = container.querySelector('.empty-state') !== null;
      if (isEmpty) return;

      const renderFn = window[fn];
      if (typeof renderFn === 'function') {
        try { renderFn(data); } catch (e) { console.warn(`[EditDataset] ${fn} failed:`, e); }
      }
    });

    // Also refresh the vd-table (View Dataset section) if it has been rendered
    const vdWrap = document.getElementById('vd-table-wrap');
    if (vdWrap && !vdWrap.querySelector('.empty-state')) {
      if (typeof window.initViewDataset === 'function') window.initViewDataset(data);
    }
  }

  // ── Fallback minimal EDA when /dataset/edit is unavailable ─────────────
  // Builds just enough structure so all render functions work correctly.
  function _buildFallbackEDA(rows, existingData) {
    if (!existingData || !rows.length) return existingData;

    const n       = rows.length;
    const hdrs    = Object.keys(rows[0]).filter(h => h !== '_section');
    const pct25   = rows.slice(0, Math.max(1, Math.floor(n * 0.25)));
    const pct50   = rows.slice(0, Math.max(1, Math.floor(n * 0.50)));
    const pct75   = rows.slice(0, Math.max(1, Math.floor(n * 0.75)));

    // Deep clone existing EDA and patch the parts that change with row edits
    const fresh = JSON.parse(JSON.stringify(existingData));

    // Update overview row count
    fresh.overview.rows = n;

    // Update dataset slices
    fresh.dataset_slices = {
      head    : { '25': pct25, '50': pct50, '75': pct75, '100': [...rows] },
      tail    : {
        '25': rows.slice(Math.max(0, Math.floor(n * 0.75))),
        '50': rows.slice(Math.max(0, Math.floor(n * 0.50))),
        '75': rows.slice(Math.max(0, Math.floor(n * 0.25))),
        '100': [...rows],
      },
      missing           : (fresh.dataset_slices?.missing || []),
      total_rows        : n,
      total_cols        : hdrs.length,
      col_names         : hdrs,
      missing_cols_count: fresh.dataset_slices?.missing_cols_count || 0,
    };

    // Recompute duplicate count estimate (exact would need backend)
    fresh.data_quality = fresh.data_quality || {};

    // Update preview rows
    fresh.preview = rows.slice(0, 10).map(r => {
      const out = {};
      hdrs.forEach(h => out[h] = r[h] ?? null);
      return out;
    });

    // Update value_counts for categorical columns
    const catCols = fresh.overview?.categorical_columns || [];
    catCols.forEach(col => {
      const freq = {};
      rows.forEach(r => {
        const v = String(r[col] ?? '');
        if (v && v !== 'nan') freq[v] = (freq[v] || 0) + 1;
      });
      fresh.value_counts = fresh.value_counts || {};
      fresh.value_counts[col] = Object.fromEntries(
        Object.entries(freq).sort((a,b) => b[1]-a[1]).slice(0, 50)
      );
    });

    // Update statistics for numeric columns
    const numCols = fresh.overview?.numeric_columns || [];
    numCols.forEach(col => {
      const nums = rows.map(r => parseFloat(r[col])).filter(v => !isNaN(v));
      if (!nums.length) return;
      const mean   = nums.reduce((a,b)=>a+b,0) / nums.length;
      const sorted = [...nums].sort((a,b)=>a-b);
      const median = sorted.length % 2 === 0
        ? (sorted[sorted.length/2-1] + sorted[sorted.length/2]) / 2
        : sorted[Math.floor(sorted.length/2)];
      const variance = nums.reduce((a,b)=>a+(b-mean)**2,0) / nums.length;
      const std      = Math.sqrt(variance);
      fresh.statistics = fresh.statistics || {};
      fresh.statistics[col] = {
        ...(fresh.statistics[col] || {}),
        mean            : parseFloat(mean.toFixed(4)),
        median          : parseFloat(median.toFixed(4)),
        std             : parseFloat(std.toFixed(4)),
        min             : parseFloat(Math.min(...nums).toFixed(4)),
        max             : parseFloat(Math.max(...nums).toFixed(4)),
        non_null_count  : nums.length,
        missing_count   : n - nums.length,
      };
    });

    return fresh;
  }

  // ── Export ─────────────────────────────────────────────────────────────────
  function exportCSV() {
    const lines = [_headers.map(h=>`"${String(h).replace(/"/g,'""')}"`).join(',')];
    _editedRows.forEach(row => lines.push(_headers.map(h=>`"${String(row[h]??'').replace(/"/g,'""')}"`).join(',')));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href = url; a.download = `edited_${new Date().toISOString().slice(0,10)}.csv`;
    document.body.appendChild(a); a.click();
    document.body.removeChild(a); URL.revokeObjectURL(url);
    _toast('Edited dataset exported', 'success');
  }

  // ── CSS (injected once) ─────────────────────────────────────────────────
  function _css() {
    if (document.getElementById('ed-css')) return;
    const el = document.createElement('style');
    el.id = 'ed-css';
    el.textContent = `
      .ed-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;
        margin-bottom:1rem;padding:.75rem 1rem;background:var(--surface);
        border:1px solid var(--border);border-radius:var(--radius);}
      .ed-version-badge{display:flex;align-items:center;padding:4px 10px;
        background:var(--accent-dim);border-radius:20px;font-size:.78rem;
        border:1px solid var(--accent);}
      .ed-btn-add{background:var(--accent-dim);color:var(--accent);border-color:var(--accent);}
      .ed-btn-nan{background:rgba(245,158,11,.12);color:#f59e0b;border-color:rgba(245,158,11,.4);}
      .ed-btn-date{background:var(--accent-2-dim);color:var(--accent-2);border-color:var(--accent-2);}

      .ed-version-selector{display:flex;gap:1rem;align-items:stretch;
        margin-bottom:1rem;flex-wrap:wrap;}
      .ed-version-card{flex:1;min-width:170px;padding:1rem;
        background:var(--surface);border:2px solid var(--border);
        border-radius:var(--radius);cursor:pointer;user-select:none;
        transition:border-color .18s,transform .15s,box-shadow .18s;}
      .ed-version-card:hover{border-color:var(--accent);transform:translateY(-2px);}
      .ed-version-card.active{border-color:var(--accent);background:var(--accent-dim);
        box-shadow:0 0 0 2px var(--accent-dim);}
      .ed-vc-icon{font-size:1.5rem;margin-bottom:.3rem;}
      .ed-vc-title{font-weight:700;font-size:.88rem;margin-bottom:.15rem;}
      .ed-vc-desc{font-size:.73rem;color:var(--text-muted);margin-bottom:.3rem;}
      .ed-vc-rows{font-size:.71rem;font-family:var(--font-mono);color:var(--text-secondary);}

      .ed-dual-panel{display:grid;grid-template-columns:1fr auto 1fr;
        border:1px solid var(--border);border-radius:var(--radius);overflow:hidden;}
      .ed-panel{display:flex;flex-direction:column;min-width:0;}
      .ed-panel-header{display:flex;align-items:center;justify-content:space-between;
        padding:.6rem 1rem;border-bottom:1px solid var(--border);background:var(--surface-2);}
      .ed-panel-label{font-size:.78rem;font-weight:700;}
      .ed-panel-label.original{color:var(--text-secondary);}
      .ed-panel-label.edited{color:var(--accent);}
      .ed-panel-meta{font-size:.72rem;color:var(--text-muted);font-family:var(--font-mono);}
      .ed-table-wrap{overflow:auto;max-height:480px;}
      .ed-divider{display:flex;align-items:center;justify-content:center;
        width:34px;background:var(--surface-2);
        border-left:1px solid var(--border);border-right:1px solid var(--border);
        color:var(--text-muted);font-size:.9rem;}
      .ed-tbl{min-width:max-content;}

      .ed-col-hdr{position:relative;}
      .ed-col-act{background:none;border:none;cursor:pointer;font-size:.62rem;
        padding:1px 3px;border-radius:3px;color:var(--text-muted);line-height:1;
        transition:background .15s,color .15s;}
      .ed-col-act:hover{background:var(--surface-2);color:var(--text);}

      .ed-cell{cursor:pointer;position:relative;transition:background .1s;}
      .ed-cell:hover{background:var(--accent-dim)!important;}
      .ed-changed{background:rgba(245,158,11,.12)!important;border-left:2px solid #f59e0b!important;}
      .ed-empty{background:rgba(239,68,68,.08)!important;}
      .ed-cell-txt{display:block;}
      .ed-inp{width:100%;padding:4px 6px;background:var(--surface-3);
        border:1px solid var(--accent);border-radius:4px;color:var(--text);
        font-size:.83rem;font-family:var(--font-body);outline:none;
        box-shadow:0 0 0 2px var(--accent-dim);}
      .ed-row-del td{opacity:.4;text-decoration:line-through;background:rgba(239,68,68,.06)!important;}

      .ed-fp{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);
        width:min(700px,92vw);max-height:85vh;overflow-y:auto;
        background:var(--surface);border:1px solid var(--border);
        border-radius:14px;box-shadow:0 24px 80px rgba(0,0,0,.5);z-index:4000;}
      .ed-fp-hdr{display:flex;align-items:center;justify-content:space-between;
        padding:1rem 1.25rem;border-bottom:1px solid var(--border);
        font-weight:700;font-size:.9rem;font-family:var(--font-display);
        position:sticky;top:0;background:var(--surface);z-index:1;}
      .ed-fp-hdr button{background:var(--surface-2);border:1px solid var(--border);
        border-radius:6px;width:28px;height:28px;cursor:pointer;color:var(--text-muted);font-size:.85rem;}
      .ed-fp-body{padding:1.25rem;}
      .ed-fp-section{border:1px solid var(--border);border-radius:8px;padding:.85rem;}
      .ed-fp-sec-title{font-size:.73rem;font-weight:700;color:var(--text-muted);
        letter-spacing:.06em;text-transform:uppercase;margin-bottom:.5rem;}

      .ed-nan-row{display:flex;align-items:center;gap:.75rem;padding:.35rem 0;
        border-bottom:1px solid var(--border);}
      .ed-nan-row:last-child{border-bottom:none;}
      .ed-nan-col{font-family:var(--font-mono);font-size:.78rem;min-width:130px;color:var(--text-secondary);}
      .ed-nan-btns{display:flex;gap:4px;flex-wrap:wrap;}
      .ed-nan-btn{padding:3px 10px;border:1px solid var(--border);border-radius:5px;
        font-size:.73rem;cursor:pointer;background:var(--surface-2);
        color:var(--text-muted);font-family:var(--font-body);transition:all .15s;}
      .ed-nan-btn:hover{background:var(--accent);color:#fff;border-color:var(--accent);}

      .ed-date-groups{display:grid;grid-template-columns:1fr 1fr;gap:.75rem;margin-top:.75rem;}
      .ed-date-group{background:var(--surface-2);border:1px solid var(--border);border-radius:8px;padding:.75rem;}
      .ed-date-group-title{font-size:.7rem;font-weight:700;color:var(--text-muted);
        letter-spacing:.05em;text-transform:uppercase;margin-bottom:.4rem;}
      .ed-date-fmt-btn{display:inline-block;margin:2px 3px;padding:3px 9px;
        background:var(--surface);border:1px solid var(--border);border-radius:12px;
        font-size:.7rem;cursor:pointer;color:var(--text-secondary);
        font-family:var(--font-mono);transition:all .15s;}
      .ed-date-fmt-btn:hover{background:var(--accent);color:#fff;border-color:var(--accent);}

      @media(max-width:700px){
        .ed-dual-panel{grid-template-columns:1fr;}
        .ed-divider{display:none;}
        .ed-date-groups{grid-template-columns:1fr;}
      }
    `;
    document.head.appendChild(el);
  }

  // ── Public ────────────────────────────────────────────────────────────────
  return {
    init, addRow, addColumn, deleteSelected, deleteColumn,
    openRenameModal, _confirmRename, _toggleAll, _toggleDel,
    _startEdit, resetEdits,
    openNanPanel, fillNaN, fillAllNaN,
    openDatePanel, applyDateFmt, applyCustomFmt,
    selectVersion, applyVersion, exportCSV,
    // pipeline helpers exposed for debugging
    _reRenderAllSections,
  };
})();

window.EditDatasetManager = EditDatasetManager;

// ── Hook showSection without touching eda.js ─────────────────────────────────
// Wraps the existing showSection function non-destructively.
// Waits until _globalDataForCode is actually populated before calling init()
// so navigating to Edit Dataset immediately after upload always works.
(function _hookEdit() {
  // Retry until window.showSection exists (eda.js may still be parsing)
  if (!window.showSection) { setTimeout(_hookEdit, 50); return; }

  const _orig = window.showSection;

  window.showSection = function(name) {
    _orig(name);
    if (name !== 'edit-data') return;

    // If data already loaded — init immediately
    if (window._globalDataForCode) {
      EditDatasetManager.init();
      return;
    }

    // Data not yet available — poll every 200 ms for up to 10 s
    let waited = 0;
    const poll = setInterval(() => {
      waited += 200;
      if (window._globalDataForCode) {
        clearInterval(poll);
        EditDatasetManager.init();
      } else if (waited >= 10000) {
        clearInterval(poll);
        EditDatasetManager.init();
      }
    }, 200);
  };
})();
