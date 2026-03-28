/**
 * account.js — Kore_data-ex Account Settings Module  v1.0
 *
 * Features:
 *   · Personal Info (name, avatar, DOB, address)
 *   · Security (password, OTP status)
 *   · Email & Phone verification (OTP-based)
 *   · Professional Info (role, skills, experience, resume)
 *   · Login Activity log
 *   · Delete Account flow
 *
 * Usage in home.html:
 *   <script src="/static/Js/account.js"></script>
 *   AccountSettings.open();
 *
 * API endpoints required (see account_routes.py):
 *   GET  /account/profile
 *   POST /account/profile/update
 *   POST /account/avatar/upload
 *   POST /account/verify/email/send
 *   POST /account/verify/email/confirm
 *   POST /account/verify/phone/send
 *   POST /account/verify/phone/confirm
 *   POST /account/resume/upload
 *   GET  /account/activity
 *   POST /account/delete
 */

const AccountSettings = (() => {
  'use strict';

  // ── State ──────────────────────────────────────────────────────────────────
  let _profile      = null;
  let _activeTab    = 'personal';
  let _otpTarget    = null;   // 'email' | 'phone'
  let _otpTimer     = null;
  let _otpSeconds   = 120;

  // ── Helpers ────────────────────────────────────────────────────────────────
  const _token = () => localStorage.getItem('kore_token') || '';
  const _auth  = () => ({ 'Authorization': 'Bearer ' + _token(), 'Content-Type': 'application/json' });
  const _esc   = (s) => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');

  function _toast(msg, type = 'success') {
    const existing = document.getElementById('acct-toast');
    if (existing) existing.remove();
    const t = document.createElement('div');
    t.id = 'acct-toast';
    const bg = type === 'success' ? 'var(--success)' : type === 'error' ? 'var(--danger)' : 'var(--accent)';
    t.style.cssText = `
      position:fixed; bottom:24px; right:24px; z-index:99999;
      background:${bg}; color:#fff; padding:12px 20px;
      border-radius:10px; font-size:0.85rem; font-weight:600;
      box-shadow:0 4px 20px rgba(0,0,0,0.4);
      animation:acctFadeIn 0.25s ease;
      max-width:320px; line-height:1.4;
    `;
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 3500);
  }

  function _setBtn(id, loading, orig) {
    const el = document.getElementById(id);
    if (!el) return;
    el.disabled   = loading;
    el.textContent = loading ? 'Please wait…' : (orig || el._orig || el.textContent);
    if (!loading && orig) el._orig = orig;
  }

  // ── Build full modal HTML ──────────────────────────────────────────────────
  function _buildModal() {
    if (document.getElementById('acctModal')) return;

    const style = document.createElement('style');
    style.textContent = `
      @keyframes acctFadeIn { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }
      @keyframes acctSlideIn { from { opacity:0; transform:translateX(10px); } to { opacity:1; transform:none; } }

      #acctModal {
        display:none; position:fixed; inset:0; z-index:8000;
        background:rgba(0,0,0,0.7); backdrop-filter:blur(6px);
        align-items:center; justify-content:center; padding:16px;
      }
      #acctModal.open { display:flex; }

      .acct-shell {
        width:100%; max-width:860px; max-height:92vh;
        background:var(--surface); border:1px solid var(--border);
        border-radius:18px; overflow:hidden; display:flex;
        box-shadow:0 24px 80px rgba(0,0,0,0.6);
        animation:acctFadeIn 0.25s ease;
      }

      /* ── Sidebar ── */
      .acct-sidebar {
        width:210px; min-width:210px; background:var(--surface-2);
        border-right:1px solid var(--border);
        display:flex; flex-direction:column; overflow-y:auto;
        padding:20px 0;
      }
      .acct-sidebar-header {
        padding:0 16px 20px; border-bottom:1px solid var(--border);
        margin-bottom:8px;
      }
      .acct-avatar-wrap {
        position:relative; width:56px; height:56px; margin-bottom:10px;
      }
      .acct-avatar {
        width:56px; height:56px; border-radius:14px;
        background:var(--accent-dim); color:var(--accent);
        display:flex; align-items:center; justify-content:center;
        font-family:var(--font-display); font-weight:800; font-size:1.2rem;
        overflow:hidden; cursor:pointer; border:2px solid var(--border);
        transition:border-color 0.2s;
      }
      .acct-avatar:hover { border-color:var(--accent); }
      .acct-avatar img { width:100%; height:100%; object-fit:cover; }
      .acct-avatar-edit {
        position:absolute; bottom:-4px; right:-4px;
        width:20px; height:20px; background:var(--accent); border-radius:6px;
        display:flex; align-items:center; justify-content:center;
        font-size:0.6rem; cursor:pointer; border:2px solid var(--surface-2);
      }
      .acct-user-name {
        font-weight:700; font-size:0.88rem;
        white-space:nowrap; overflow:hidden; text-overflow:ellipsis;
      }
      .acct-login-id {
        font-size:0.72rem; color:var(--text-muted);
        font-family:var(--font-mono);
      }

      .acct-nav-item {
        display:flex; align-items:center; gap:9px;
        padding:9px 16px; cursor:pointer; font-size:0.83rem;
        color:var(--text-secondary); border-radius:0; margin:1px 8px;
        border-radius:8px; transition:background 0.15s, color 0.15s;
        user-select:none;
      }
      .acct-nav-item:hover { background:var(--surface-3,rgba(255,255,255,0.05)); color:var(--text); }
      .acct-nav-item.active { background:var(--accent-dim); color:var(--accent); font-weight:600; }
      .acct-nav-icon { font-size:0.9rem; width:16px; text-align:center; flex-shrink:0; }
      .acct-nav-divider { height:1px; background:var(--border); margin:8px 16px; }

      .acct-danger-btn {
        margin:auto 8px 0; padding:9px 16px; background:none;
        border:1px solid rgba(239,68,68,0.3); border-radius:8px;
        color:var(--danger); font-size:0.8rem; font-family:var(--font-body);
        cursor:pointer; text-align:left; transition:all 0.2s;
        display:flex; align-items:center; gap:8px;
      }
      .acct-danger-btn:hover { background:var(--danger-dim); border-color:var(--danger); }

      /* ── Content ── */
      .acct-content {
        flex:1; overflow-y:auto; min-width:0;
      }
      .acct-content-header {
        position:sticky; top:0; z-index:10;
        background:var(--surface); border-bottom:1px solid var(--border);
        padding:16px 24px; display:flex; align-items:center; justify-content:space-between;
      }
      .acct-content-title {
        font-family:var(--font-display); font-size:1.05rem; font-weight:700;
        letter-spacing:-0.02em;
      }
      .acct-close-btn {
        background:var(--surface-2); border:1px solid var(--border);
        border-radius:8px; width:32px; height:32px;
        display:flex; align-items:center; justify-content:center;
        cursor:pointer; color:var(--text-muted); font-size:1rem;
        transition:all 0.15s;
      }
      .acct-close-btn:hover { color:var(--text); border-color:var(--border-strong); }

      .acct-tab { display:none; padding:24px; animation:acctSlideIn 0.2s ease; }
      .acct-tab.active { display:block; }

      /* ── Form elements ── */
      .acct-section {
        background:var(--surface-2,rgba(255,255,255,0.03));
        border:1px solid var(--border); border-radius:12px;
        padding:20px; margin-bottom:16px;
      }
      .acct-section-title {
        font-size:0.72rem; font-weight:700; color:var(--text-muted);
        text-transform:uppercase; letter-spacing:0.07em; margin-bottom:16px;
        display:flex; align-items:center; gap:7px;
      }
      .acct-field { margin-bottom:14px; }
      .acct-field:last-child { margin-bottom:0; }
      .acct-label {
        display:block; font-size:0.75rem; font-weight:600;
        color:var(--text-muted); margin-bottom:6px; letter-spacing:0.03em;
      }
      .acct-input {
        width:100%; padding:10px 12px;
        background:var(--surface); border:1px solid var(--border);
        border-radius:8px; color:var(--text); font-family:var(--font-body);
        font-size:0.875rem; outline:none; transition:border-color 0.2s;
        box-sizing:border-box;
      }
      .acct-input:focus { border-color:var(--accent); }
      .acct-input:disabled { opacity:0.5; cursor:not-allowed; }
      .acct-input::placeholder { color:var(--text-dim,#334155); }
      .acct-textarea {
        resize:vertical; min-height:80px; line-height:1.5;
      }
      .acct-select {
        appearance:none; background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath fill='%2364748b' d='M0 0l5 6 5-6z'/%3E%3C/svg%3E");
        background-repeat:no-repeat; background-position:right 12px center;
        padding-right:32px; cursor:pointer;
      }
      .acct-grid-2 { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
      .acct-grid-3 { display:grid; grid-template-columns:1fr 1fr 1fr; gap:12px; }

      .acct-verify-row {
        display:flex; align-items:center; gap:8px;
      }
      .acct-verify-row .acct-input { flex:1; }
      .acct-verify-badge {
        display:inline-flex; align-items:center; gap:4px;
        padding:3px 8px; border-radius:6px; font-size:0.72rem; font-weight:600;
        white-space:nowrap; flex-shrink:0;
      }
      .acct-verify-badge.verified { background:var(--success-dim); color:var(--success); }
      .acct-verify-badge.unverified { background:var(--danger-dim); color:var(--danger); }

      .acct-btn {
        display:inline-flex; align-items:center; gap:6px;
        padding:9px 16px; border-radius:8px; font-family:var(--font-body);
        font-size:0.83rem; font-weight:600; cursor:pointer; border:none;
        transition:all 0.2s;
      }
      .acct-btn-primary { background:var(--accent); color:#fff; }
      .acct-btn-primary:hover { background:#2563eb; transform:translateY(-1px); }
      .acct-btn-ghost {
        background:var(--surface); border:1px solid var(--border); color:var(--text-muted);
      }
      .acct-btn-ghost:hover { color:var(--text); border-color:var(--border-strong); }
      .acct-btn-danger { background:var(--danger-dim); color:var(--danger); border:1px solid transparent; }
      .acct-btn-danger:hover { background:var(--danger); color:#fff; }
      .acct-btn:disabled { opacity:0.55; cursor:not-allowed; transform:none !important; }
      .acct-btn-sm { padding:6px 12px; font-size:0.78rem; }

      .acct-row-actions { display:flex; gap:8px; justify-content:flex-end; margin-top:16px; padding-top:16px; border-top:1px solid var(--border); }

      /* ── Skill tags ── */
      .acct-tags { display:flex; flex-wrap:wrap; gap:6px; margin-top:4px; }
      .acct-tag {
        display:inline-flex; align-items:center; gap:5px;
        background:var(--accent-dim); color:var(--accent);
        padding:3px 10px; border-radius:20px; font-size:0.75rem; font-weight:600;
      }
      .acct-tag-remove {
        cursor:pointer; color:var(--accent); opacity:0.7; font-size:0.7rem; line-height:1;
      }
      .acct-tag-remove:hover { opacity:1; }
      .acct-tag-input-wrap { display:flex; gap:8px; margin-top:8px; }

      /* ── Experience cards ── */
      .acct-exp-card {
        background:var(--surface); border:1px solid var(--border);
        border-radius:10px; padding:14px; margin-bottom:10px;
        position:relative;
      }
      .acct-exp-card-title { font-weight:600; font-size:0.88rem; margin-bottom:2px; }
      .acct-exp-card-sub { font-size:0.78rem; color:var(--text-muted); }
      .acct-exp-remove {
        position:absolute; top:10px; right:10px;
        background:none; border:none; color:var(--text-muted);
        cursor:pointer; font-size:0.85rem; padding:3px 6px;
        border-radius:5px; transition:all 0.15s;
      }
      .acct-exp-remove:hover { background:var(--danger-dim); color:var(--danger); }

      /* ── Activity log ── */
      .acct-activity-item {
        display:flex; align-items:center; gap:12px;
        padding:10px 0; border-bottom:1px solid var(--border);
        font-size:0.82rem;
      }
      .acct-activity-item:last-child { border-bottom:none; }
      .acct-activity-dot {
        width:8px; height:8px; border-radius:50%; flex-shrink:0;
        background:var(--accent-2);
      }
      .acct-activity-info { flex:1; }
      .acct-activity-time { font-family:var(--font-mono); font-size:0.72rem; color:var(--text-muted); white-space:nowrap; }

      /* ── OTP boxes ── */
      .acct-otp-row { display:flex; gap:8px; justify-content:center; margin:16px 0 8px; }
      .acct-otp-box {
        width:44px; height:52px; background:var(--surface); border:1px solid var(--border);
        border-radius:10px; text-align:center; font-size:1.3rem;
        font-family:var(--font-display); font-weight:700; color:var(--text);
        outline:none; transition:border-color 0.2s; caret-color:var(--accent);
      }
      .acct-otp-box:focus { border-color:var(--accent); box-shadow:0 0 0 3px rgba(59,130,246,0.15); }
      .acct-otp-box.filled { border-color:var(--accent); background:var(--accent-dim); }

      /* ── Password strength ── */
      .acct-strength-wrap { margin-top:6px; }
      .acct-strength-bar { height:4px; border-radius:2px; background:var(--border); overflow:hidden; }
      .acct-strength-fill { height:100%; border-radius:2px; transition:width 0.3s, background 0.3s; width:0; }
      .acct-strength-label { font-size:0.72rem; color:var(--text-muted); margin-top:3px; }

      /* ── Resume upload ── */
      .acct-upload-zone {
        border:2px dashed var(--border); border-radius:10px;
        padding:24px; text-align:center; cursor:pointer;
        transition:all 0.2s; font-size:0.83rem; color:var(--text-muted);
      }
      .acct-upload-zone:hover { border-color:var(--accent); background:var(--accent-dim); }
      .acct-upload-zone.has-file { border-color:var(--accent-2); background:var(--accent-2-dim); color:var(--accent-2); }

      /* ── Responsive ── */
      @media (max-width: 640px) {
        .acct-shell { flex-direction:column; max-height:96vh; }
        .acct-sidebar { width:100%; min-width:unset; flex-direction:row; overflow-x:auto; padding:10px 8px; border-right:none; border-bottom:1px solid var(--border); }
        .acct-sidebar-header { display:none; }
        .acct-nav-divider { display:none; }
        .acct-grid-2, .acct-grid-3 { grid-template-columns:1fr; }
        .acct-danger-btn { display:none; }
      }
    `;
    document.head.appendChild(style);

    const modal = document.createElement('div');
    modal.id = 'acctModal';
    modal.innerHTML = `
      <div class="acct-shell">

        <!-- ── Sidebar ── -->
        <aside class="acct-sidebar">
          <div class="acct-sidebar-header">
            <div class="acct-avatar-wrap">
              <div class="acct-avatar" id="acctAvatarDisplay" onclick="AccountSettings._triggerAvatarUpload()" title="Change photo">
                <span id="acctAvatarInitials">?</span>
              </div>
              <div class="acct-avatar-edit" onclick="AccountSettings._triggerAvatarUpload()">✏</div>
            </div>
            <div class="acct-user-name" id="acctSidebarName">—</div>
            <div class="acct-login-id" id="acctSidebarId">—</div>
            <input type="file" id="acctAvatarInput" accept="image/*" style="display:none" onchange="AccountSettings._uploadAvatar(this)">
          </div>

          <div class="acct-nav-item active" data-tab="personal" onclick="AccountSettings._switchTab('personal')">
            <span class="acct-nav-icon">👤</span> Personal Info
          </div>
          <div class="acct-nav-item" data-tab="security" onclick="AccountSettings._switchTab('security')">
            <span class="acct-nav-icon">🔐</span> Security
          </div>
          <div class="acct-nav-item" data-tab="professional" onclick="AccountSettings._switchTab('professional')">
            <span class="acct-nav-icon">💼</span> Professional
          </div>
          <div class="acct-nav-item" data-tab="activity" onclick="AccountSettings._switchTab('activity')">
            <span class="acct-nav-icon">📋</span> Login Activity
          </div>

          <div class="acct-nav-divider"></div>

          <button class="acct-danger-btn" onclick="AccountSettings._confirmDelete()">
            🗑 Delete Account
          </button>
        </aside>

        <!-- ── Content ── -->
        <div class="acct-content">
          <div class="acct-content-header">
            <div class="acct-content-title" id="acctContentTitle">Personal Information</div>
            <div class="acct-close-btn" onclick="AccountSettings.close()">✕</div>
          </div>

          <!-- ════ TAB: Personal ════ -->
          <div class="acct-tab active" id="acct-tab-personal">

            <div class="acct-section">
              <div class="acct-section-title">📋 Basic Details</div>
              <div class="acct-grid-2">
                <div class="acct-field">
                  <label class="acct-label">First Name</label>
                  <input class="acct-input" id="acctFirstName" placeholder="John" autocomplete="given-name">
                </div>
                <div class="acct-field">
                  <label class="acct-label">Last Name</label>
                  <input class="acct-input" id="acctLastName" placeholder="Doe" autocomplete="family-name">
                </div>
              </div>
              <div class="acct-field">
                <label class="acct-label">Display Name / Username</label>
                <input class="acct-input" id="acctDisplayName" placeholder="How you want to appear">
              </div>
              <div class="acct-field">
                <label class="acct-label">Date of Birth</label>
                <input class="acct-input" id="acctDob" type="date">
              </div>
              <div class="acct-field">
                <label class="acct-label">Bio / About</label>
                <textarea class="acct-input acct-textarea" id="acctBio" placeholder="A short bio about yourself…"></textarea>
              </div>
              <div class="acct-row-actions">
                <button class="acct-btn acct-btn-primary" id="acctSaveBasicBtn" onclick="AccountSettings._saveBasic()">
                  💾 Save Changes
                </button>
              </div>
            </div>

            <div class="acct-section">
              <div class="acct-section-title">📬 Contact Details</div>

              <!-- Email -->
              <div class="acct-field">
                <label class="acct-label">Email Address</label>
                <div class="acct-verify-row">
                  <input class="acct-input" id="acctEmail" placeholder="you@example.com" type="email" autocomplete="email">
                  <span class="acct-verify-badge unverified" id="acctEmailBadge">✗ Unverified</span>
                </div>
                <div style="margin-top:8px; display:flex; gap:8px; flex-wrap:wrap;">
                  <button class="acct-btn acct-btn-ghost acct-btn-sm" id="acctVerifyEmailBtn"
                          onclick="AccountSettings._sendVerifyOTP('email')">
                    📧 Verify Email
                  </button>
                </div>
              </div>

              <!-- Phone -->
              <div class="acct-field">
                <label class="acct-label">Phone Number</label>
                <div class="acct-verify-row">
                  <input class="acct-input" id="acctPhone" placeholder="+91 9876543210" type="tel" autocomplete="tel">
                  <span class="acct-verify-badge unverified" id="acctPhoneBadge">✗ Unverified</span>
                </div>
                <div style="margin-top:8px;">
                  <button class="acct-btn acct-btn-ghost acct-btn-sm" id="acctVerifyPhoneBtn"
                          onclick="AccountSettings._sendVerifyOTP('phone')">
                    📱 Verify Phone
                  </button>
                </div>
              </div>

              <!-- OTP inline verification box -->
              <div id="acctVerifyOTPBox" style="display:none; background:var(--surface); border:1px solid var(--accent); border-radius:10px; padding:16px; margin-top:12px;">
                <div style="font-size:0.82rem; color:var(--text-secondary); margin-bottom:4px;">
                  Enter the 6-digit OTP sent to <strong id="acctOtpSentTo">—</strong>
                </div>
                <div class="acct-otp-row">
                  <input class="acct-otp-box" type="text" inputmode="numeric" maxlength="1" id="avotp1"
                    oninput="AccountSettings._otpInput(this,null,'avotp2')"
                    onkeydown="AccountSettings._otpKeydown(event,this,null,'avotp2')">
                  <input class="acct-otp-box" type="text" inputmode="numeric" maxlength="1" id="avotp2"
                    oninput="AccountSettings._otpInput(this,'avotp1','avotp3')"
                    onkeydown="AccountSettings._otpKeydown(event,this,'avotp1','avotp3')">
                  <input class="acct-otp-box" type="text" inputmode="numeric" maxlength="1" id="avotp3"
                    oninput="AccountSettings._otpInput(this,'avotp2','avotp4')"
                    onkeydown="AccountSettings._otpKeydown(event,this,'avotp2','avotp4')">
                  <input class="acct-otp-box" type="text" inputmode="numeric" maxlength="1" id="avotp4"
                    oninput="AccountSettings._otpInput(this,'avotp3','avotp5')"
                    onkeydown="AccountSettings._otpKeydown(event,this,'avotp3','avotp5')">
                  <input class="acct-otp-box" type="text" inputmode="numeric" maxlength="1" id="avotp5"
                    oninput="AccountSettings._otpInput(this,'avotp4','avotp6')"
                    onkeydown="AccountSettings._otpKeydown(event,this,'avotp4','avotp6')">
                  <input class="acct-otp-box" type="text" inputmode="numeric" maxlength="1" id="avotp6"
                    oninput="AccountSettings._otpInput(this,'avotp5',null)"
                    onkeydown="AccountSettings._otpKeydown(event,this,'avotp5',null)">
                </div>
                <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px; margin-top:8px;">
                  <span style="font-size:0.75rem; color:var(--text-muted);">
                    Expires in <strong id="acctOtpTimer" style="color:var(--accent);">02:00</strong>
                  </span>
                  <div style="display:flex; gap:8px;">
                    <button class="acct-btn acct-btn-ghost acct-btn-sm" onclick="AccountSettings._cancelVerifyOTP()">Cancel</button>
                    <button class="acct-btn acct-btn-primary acct-btn-sm" id="acctConfirmOtpBtn"
                            onclick="AccountSettings._confirmVerifyOTP()">Confirm OTP</button>
                  </div>
                </div>
              </div>

              <div class="acct-row-actions">
                <button class="acct-btn acct-btn-primary" id="acctSaveContactBtn" onclick="AccountSettings._saveContact()">
                  💾 Save Contact
                </button>
              </div>
            </div>

            <div class="acct-section">
              <div class="acct-section-title">📍 Address Details</div>
              <div class="acct-field">
                <label class="acct-label">Street Address</label>
                <input class="acct-input" id="acctStreet" placeholder="123 Main Street" autocomplete="street-address">
              </div>
              <div class="acct-grid-2">
                <div class="acct-field">
                  <label class="acct-label">City</label>
                  <input class="acct-input" id="acctCity" placeholder="Mumbai" autocomplete="address-level2">
                </div>
                <div class="acct-field">
                  <label class="acct-label">State / Province</label>
                  <input class="acct-input" id="acctState" placeholder="Maharashtra" autocomplete="address-level1">
                </div>
              </div>
              <div class="acct-grid-2">
                <div class="acct-field">
                  <label class="acct-label">ZIP / Postal Code</label>
                  <input class="acct-input" id="acctZip" placeholder="400001" autocomplete="postal-code">
                </div>
                <div class="acct-field">
                  <label class="acct-label">Country</label>
                  <input class="acct-input" id="acctCountry" placeholder="India" autocomplete="country-name">
                </div>
              </div>
              <div class="acct-row-actions">
                <button class="acct-btn acct-btn-primary" id="acctSaveAddrBtn" onclick="AccountSettings._saveAddress()">
                  💾 Save Address
                </button>
              </div>
            </div>

          </div>

          <!-- ════ TAB: Security ════ -->
          <div class="acct-tab" id="acct-tab-security">

            <div class="acct-section">
              <div class="acct-section-title">🔐 Password Management</div>
              <div style="background:var(--accent-dim); border:1px solid var(--accent); border-radius:8px; padding:12px 14px; font-size:0.82rem; color:var(--text-secondary); margin-bottom:16px; line-height:1.6;">
                <strong style="color:var(--accent);">Passwordless by default.</strong>
                Kore uses OTP-based login — no password required. You can optionally set a password for faster logins.
              </div>

              <div class="acct-field">
                <label class="acct-label">New Password</label>
                <input class="acct-input" id="acctNewPw" type="password" placeholder="Min 8 characters"
                       oninput="AccountSettings._checkPwStrength(this.value)">
                <div class="acct-strength-wrap" id="acctPwStrengthWrap" style="display:none;">
                  <div class="acct-strength-bar"><div class="acct-strength-fill" id="acctPwStrengthBar"></div></div>
                  <div class="acct-strength-label" id="acctPwStrengthLabel"></div>
                </div>
              </div>
              <div class="acct-field">
                <label class="acct-label">Confirm New Password</label>
                <input class="acct-input" id="acctConfirmPw" type="password" placeholder="Re-enter password">
              </div>
              <div class="acct-row-actions">
                <button class="acct-btn acct-btn-primary" id="acctSavePwBtn" onclick="AccountSettings._savePassword()">
                  🔒 Set Password
                </button>
              </div>
            </div>

            <div class="acct-section">
              <div class="acct-section-title">🛡 Account ID & Security Info</div>
              <div class="acct-field">
                <label class="acct-label">Login ID (read-only)</label>
                <div style="display:flex; gap:8px; align-items:center;">
                  <input class="acct-input" id="acctLoginIdDisplay" readonly
                         style="font-family:var(--font-mono); font-size:0.9rem; cursor:default;">
                  <button class="acct-btn acct-btn-ghost acct-btn-sm" onclick="AccountSettings._copyLoginId()" title="Copy Login ID">📋</button>
                </div>
              </div>
              <div class="acct-field">
                <label class="acct-label">Account Created</label>
                <input class="acct-input" id="acctCreatedAt" readonly style="cursor:default; opacity:0.7;">
              </div>
              <div class="acct-field">
                <label class="acct-label">Last Login</label>
                <input class="acct-input" id="acctLastLogin" readonly style="cursor:default; opacity:0.7;">
              </div>
            </div>

            <div class="acct-section">
              <div class="acct-section-title">🚪 Session Management</div>
              <div style="font-size:0.83rem; color:var(--text-muted); margin-bottom:12px;">
                Sign out from your current session or all active sessions.
              </div>
              <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button class="acct-btn acct-btn-ghost" onclick="AccountSettings.close(); logout()">
                  ⬡ Sign Out (Current)
                </button>
              </div>
            </div>

          </div>

          <!-- ════ TAB: Professional ════ -->
          <div class="acct-tab" id="acct-tab-professional">

            <div class="acct-section">
              <div class="acct-section-title">💼 Current Role</div>
              <div class="acct-grid-2">
                <div class="acct-field">
                  <label class="acct-label">Job Title</label>
                  <input class="acct-input" id="acctJobTitle" placeholder="Data Scientist">
                </div>
                <div class="acct-field">
                  <label class="acct-label">Company / Organisation</label>
                  <input class="acct-input" id="acctCompany" placeholder="Acme Corp">
                </div>
              </div>
              <div class="acct-grid-2">
                <div class="acct-field">
                  <label class="acct-label">Industry</label>
                  <select class="acct-input acct-select" id="acctIndustry">
                    <option value="">Select industry</option>
                    <option>Technology</option>
                    <option>Finance</option>
                    <option>Healthcare</option>
                    <option>Education</option>
                    <option>E-Commerce</option>
                    <option>Manufacturing</option>
                    <option>Media & Entertainment</option>
                    <option>Consulting</option>
                    <option>Other</option>
                  </select>
                </div>
                <div class="acct-field">
                  <label class="acct-label">Years of Experience</label>
                  <select class="acct-input acct-select" id="acctYearsExp">
                    <option value="">Select</option>
                    <option>0–1 years</option>
                    <option>1–3 years</option>
                    <option>3–5 years</option>
                    <option>5–10 years</option>
                    <option>10+ years</option>
                  </select>
                </div>
              </div>
              <div class="acct-field">
                <label class="acct-label">LinkedIn Profile URL</label>
                <input class="acct-input" id="acctLinkedIn" placeholder="https://linkedin.com/in/yourname" type="url">
              </div>
            </div>

            <div class="acct-section">
              <div class="acct-section-title">🧠 Skills & Expertise</div>
              <div class="acct-tags" id="acctSkillTags">
                <!-- populated dynamically -->
              </div>
              <div class="acct-tag-input-wrap">
                <input class="acct-input" id="acctSkillInput" placeholder="Add a skill (e.g. Python, SQL, ML)" style="flex:1;"
                       onkeydown="if(event.key==='Enter'){event.preventDefault(); AccountSettings._addSkill();}">
                <button class="acct-btn acct-btn-ghost acct-btn-sm" onclick="AccountSettings._addSkill()">+ Add</button>
              </div>
            </div>

            <div class="acct-section">
              <div class="acct-section-title">📄 Resume / CV</div>
              <div class="acct-upload-zone" id="acctResumeZone" onclick="document.getElementById('acctResumeInput').click()">
                <div style="font-size:1.5rem; margin-bottom:6px;">📎</div>
                <div id="acctResumeLabel">Click to upload Resume (PDF / DOC / DOCX)</div>
                <div style="font-size:0.72rem; margin-top:4px; opacity:0.7;">Max 5 MB</div>
              </div>
              <input type="file" id="acctResumeInput" accept=".pdf,.doc,.docx" style="display:none"
                     onchange="AccountSettings._handleResumeUpload(this)">
            </div>

            <div class="acct-section">
              <div class="acct-section-title">🏢 Work Experience</div>
              <div id="acctExpList"><!-- rendered dynamically --></div>
              <button class="acct-btn acct-btn-ghost acct-btn-sm" style="margin-top:8px;"
                      onclick="AccountSettings._openAddExp()">+ Add Experience</button>

              <!-- Add experience inline form -->
              <div id="acctAddExpForm" style="display:none; margin-top:12px; background:var(--surface); border:1px solid var(--border); border-radius:10px; padding:16px;">
                <div class="acct-grid-2">
                  <div class="acct-field">
                    <label class="acct-label">Company</label>
                    <input class="acct-input" id="acctExpCompany" placeholder="Company name">
                  </div>
                  <div class="acct-field">
                    <label class="acct-label">Role / Title</label>
                    <input class="acct-input" id="acctExpRole" placeholder="Software Engineer">
                  </div>
                </div>
                <div class="acct-grid-2">
                  <div class="acct-field">
                    <label class="acct-label">Start Date</label>
                    <input class="acct-input" id="acctExpStart" type="month">
                  </div>
                  <div class="acct-field">
                    <label class="acct-label">End Date (or blank if current)</label>
                    <input class="acct-input" id="acctExpEnd" type="month" placeholder="Leave blank if current">
                  </div>
                </div>
                <div style="display:flex; gap:8px; margin-top:8px;">
                  <button class="acct-btn acct-btn-primary acct-btn-sm" onclick="AccountSettings._saveExp()">Save</button>
                  <button class="acct-btn acct-btn-ghost acct-btn-sm" onclick="document.getElementById('acctAddExpForm').style.display='none'">Cancel</button>
                </div>
              </div>
            </div>

            <div class="acct-row-actions">
              <button class="acct-btn acct-btn-primary" id="acctSaveProfBtn" onclick="AccountSettings._saveProfessional()">
                💾 Save Professional Info
              </button>
            </div>

          </div>

          <!-- ════ TAB: Activity ════ -->
          <div class="acct-tab" id="acct-tab-activity">
            <div class="acct-section">
              <div class="acct-section-title">📋 Login History</div>
              <div id="acctActivityList">
                <div style="text-align:center; padding:2rem; color:var(--text-muted); font-size:0.85rem;">Loading…</div>
              </div>
            </div>
          </div>

        </div><!-- /acct-content -->
      </div><!-- /acct-shell -->
    `;
    document.body.appendChild(modal);

    // Close on backdrop
    modal.addEventListener('click', e => { if (e.target === modal) AccountSettings.close(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') AccountSettings.close(); });
  }

  // ── Tab switching ──────────────────────────────────────────────────────────
  const TAB_TITLES = {
    personal:     'Personal Information',
    security:     'Security & Password',
    professional: 'Professional Profile',
    activity:     'Login Activity',
  };

  function _switchTab(tab) {
    _activeTab = tab;
    document.querySelectorAll('.acct-nav-item').forEach(el => {
      el.classList.toggle('active', el.dataset.tab === tab);
    });
    document.querySelectorAll('.acct-tab').forEach(el => {
      el.classList.toggle('active', el.id === `acct-tab-${tab}`);
    });
    const titleEl = document.getElementById('acctContentTitle');
    if (titleEl) titleEl.textContent = TAB_TITLES[tab] || tab;

    if (tab === 'activity') _loadActivity();
  }

  // ── Profile load ───────────────────────────────────────────────────────────
  async function _loadProfile() {
    try {
      const res  = await fetch('/account/profile', { headers: _auth() });
      if (!res.ok) throw new Error('profile fetch failed');
      _profile = await res.json();
    } catch {
      // fallback: build from localStorage
      _profile = {
        first_name:    localStorage.getItem('kore_name')?.split(' ')[0] || '',
        last_name:     localStorage.getItem('kore_name')?.split(' ').slice(1).join(' ') || '',
        email:         localStorage.getItem('kore_email')     || '',
        login_id:      localStorage.getItem('kore_login_id')  || localStorage.getItem('kore_user_id') || '',
        email_verified: false,
        phone_verified: false,
        skills: [],
        experience: [],
        created_at: null,
        last_login: null,
      };
    }
    _populateFields();
  }

  function _populateFields() {
    if (!_profile) return;
    const p = _profile;

    _set('acctFirstName',     p.first_name   || '');
    _set('acctLastName',      p.last_name    || '');
    _set('acctDisplayName',   p.display_name || '');
    _set('acctBio',           p.bio          || '');
    _set('acctDob',           p.dob          || '');
    _set('acctEmail',         p.email        || '');
    _set('acctPhone',         p.phone        || '');
    _set('acctStreet',        p.address?.street  || '');
    _set('acctCity',          p.address?.city    || '');
    _set('acctState',         p.address?.state   || '');
    _set('acctZip',           p.address?.zip     || '');
    _set('acctCountry',       p.address?.country || '');
    _set('acctJobTitle',      p.job_title    || '');
    _set('acctCompany',       p.company      || '');
    _set('acctIndustry',      p.industry     || '');
    _set('acctYearsExp',      p.years_exp    || '');
    _set('acctLinkedIn',      p.linkedin     || '');
    _set('acctLoginIdDisplay', p.login_id   || '');
    _set('acctCreatedAt',     p.created_at ? new Date(p.created_at).toLocaleDateString('en-IN', {day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '—');
    _set('acctLastLogin',     p.last_login  ? new Date(p.last_login).toLocaleDateString('en-IN',  {day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '—');

    // Verify badges
    _setBadge('acctEmailBadge',  p.email_verified);
    _setBadge('acctPhoneBadge',  p.phone_verified);

    // Sidebar
    const name = ((p.first_name || '') + ' ' + (p.last_name || '')).trim() || 'User';
    _set('acctSidebarName', name, 'text');
    _set('acctSidebarId',   p.login_id || '—', 'text');

    // Avatar
    _refreshAvatar(name, p.avatar_url);

    // Skills
    _skills = Array.isArray(p.skills) ? [...p.skills] : [];
    _renderSkillTags();

    // Experience
    _experience = Array.isArray(p.experience) ? [...p.experience] : [];
    _renderExpList();

    // Resume
    if (p.resume_name) {
      const zone  = document.getElementById('acctResumeZone');
      const label = document.getElementById('acctResumeLabel');
      if (zone)  zone.classList.add('has-file');
      if (label) label.textContent = '✓ ' + p.resume_name;
    }
  }

  function _set(id, val, mode = 'value') {
    const el = document.getElementById(id);
    if (!el) return;
    if (mode === 'text') el.textContent = val;
    else el.value = val;
  }

  function _setBadge(id, verified) {
    const el = document.getElementById(id);
    if (!el) return;
    el.className = 'acct-verify-badge ' + (verified ? 'verified' : 'unverified');
    el.textContent = verified ? '✓ Verified' : '✗ Unverified';
  }

  function _refreshAvatar(name, url) {
    const el   = document.getElementById('acctAvatarDisplay');
    const init = document.getElementById('acctAvatarInitials');
    if (!el) return;
    if (url) {
      el.innerHTML = `<img src="${_esc(url)}" alt="Avatar">`;
    } else {
      const initials = (name || 'U').split(' ').map(w => w[0]).join('').slice(0,2).toUpperCase();
      const hue      = [...(name||'')].reduce((a,c) => a + c.charCodeAt(0), 0) % 360;
      el.innerHTML   = `<span style="font-size:1.1rem;">${_esc(initials)}</span>`;
      el.style.background = `hsl(${hue},55%,35%)`;
    }
  }

  // ── Skills ─────────────────────────────────────────────────────────────────
  let _skills = [];

  function _renderSkillTags() {
    const container = document.getElementById('acctSkillTags');
    if (!container) return;
    container.innerHTML = _skills.map((s, i) => `
      <span class="acct-tag">
        ${_esc(s)}
        <span class="acct-tag-remove" onclick="AccountSettings._removeSkill(${i})">✕</span>
      </span>
    `).join('');
  }

  function _addSkill() {
    const input = document.getElementById('acctSkillInput');
    if (!input) return;
    const val = input.value.trim();
    if (!val || _skills.includes(val)) { input.value = ''; return; }
    _skills.push(val);
    input.value = '';
    _renderSkillTags();
  }

  function _removeSkill(i) {
    _skills.splice(i, 1);
    _renderSkillTags();
  }

  // ── Experience ─────────────────────────────────────────────────────────────
  let _experience = [];

  function _renderExpList() {
    const container = document.getElementById('acctExpList');
    if (!container) return;
    if (!_experience.length) {
      container.innerHTML = '<div style="font-size:0.82rem; color:var(--text-muted); padding:8px 0;">No experience added yet.</div>';
      return;
    }
    container.innerHTML = _experience.map((e, i) => `
      <div class="acct-exp-card">
        <button class="acct-exp-remove" onclick="AccountSettings._removeExp(${i})" title="Remove">🗑</button>
        <div class="acct-exp-card-title">${_esc(e.role)} <span style="color:var(--accent); font-size:0.8rem;">@ ${_esc(e.company)}</span></div>
        <div class="acct-exp-card-sub">${_esc(e.start || '')} — ${e.end ? _esc(e.end) : 'Present'}</div>
      </div>
    `).join('');
  }

  function _openAddExp() {
    const form = document.getElementById('acctAddExpForm');
    if (form) form.style.display = 'block';
    ['acctExpCompany','acctExpRole','acctExpStart','acctExpEnd'].forEach(id => {
      const el = document.getElementById(id); if (el) el.value = '';
    });
  }

  function _saveExp() {
    const company = document.getElementById('acctExpCompany')?.value.trim();
    const role    = document.getElementById('acctExpRole')?.value.trim();
    const start   = document.getElementById('acctExpStart')?.value;
    const end     = document.getElementById('acctExpEnd')?.value;
    if (!company || !role) { _toast('Company and Role are required', 'error'); return; }
    _experience.push({ company, role, start, end });
    document.getElementById('acctAddExpForm').style.display = 'none';
    _renderExpList();
  }

  function _removeExp(i) {
    _experience.splice(i, 1);
    _renderExpList();
  }

  // ── OTP helpers ────────────────────────────────────────────────────────────
  function _otpInput(cur, prevId, nextId) {
    const val = cur.value.replace(/\D/g,'');
    cur.value = val;
    cur.classList.toggle('filled', !!val);
    if (val && nextId) document.getElementById(nextId)?.focus();
  }

  function _otpKeydown(e, cur, prevId, nextId) {
    if (e.key === 'Backspace' && !cur.value && prevId) document.getElementById(prevId)?.focus();
    if (e.key === 'ArrowLeft'  && prevId) document.getElementById(prevId)?.focus();
    if (e.key === 'ArrowRight' && nextId) document.getElementById(nextId)?.focus();
  }

  function _getModalOTP() {
    return ['avotp1','avotp2','avotp3','avotp4','avotp5','avotp6']
      .map(id => document.getElementById(id)?.value || '').join('');
  }

  function _clearOTPBoxes() {
    ['avotp1','avotp2','avotp3','avotp4','avotp5','avotp6'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { el.value = ''; el.classList.remove('filled'); }
    });
  }

  function _startOtpTimer() {
    clearInterval(_otpTimer);
    _otpSeconds = 120;
    _tickOtpTimer();
    _otpTimer = setInterval(_tickOtpTimer, 1000);
  }

  function _tickOtpTimer() {
    _otpSeconds--;
    const m  = String(Math.floor(_otpSeconds / 60)).padStart(2,'0');
    const s  = String(_otpSeconds % 60).padStart(2,'0');
    const el = document.getElementById('acctOtpTimer');
    if (el) el.textContent = `${m}:${s}`;
    if (_otpSeconds <= 0) { clearInterval(_otpTimer); if (el) el.textContent = 'Expired'; }
  }

  // ── Send verify OTP ────────────────────────────────────────────────────────
  async function _sendVerifyOTP(target) {
    _otpTarget = target;
    const contact = target === 'email'
      ? document.getElementById('acctEmail')?.value.trim()
      : document.getElementById('acctPhone')?.value.trim();

    if (!contact) { _toast(`Enter ${target} first`, 'error'); return; }

    const btnId = target === 'email' ? 'acctVerifyEmailBtn' : 'acctVerifyPhoneBtn';
    _setBtn(btnId, true);

    try {
      const res  = await fetch('/account/verify/' + target + '/send', {
        method:  'POST',
        headers: _auth(),
        body:    JSON.stringify({ contact }),
      });
      const data = await res.json();
      if (!res.ok) { _toast(data.detail || 'Failed to send OTP', 'error'); return; }

      const sentTo = document.getElementById('acctOtpSentTo');
      if (sentTo) sentTo.textContent = contact;
      document.getElementById('acctVerifyOTPBox').style.display = 'block';
      _clearOTPBoxes();
      _startOtpTimer();
      setTimeout(() => document.getElementById('avotp1')?.focus(), 100);

      if (data.demo_otp) _toast('Demo OTP: ' + data.demo_otp, 'info');

    } catch { _toast('Network error', 'error'); }
    finally  { _setBtn(btnId, false); }
  }

  async function _confirmVerifyOTP() {
    const otp = _getModalOTP();
    if (otp.length < 6) { _toast('Enter all 6 digits', 'error'); return; }

    _setBtn('acctConfirmOtpBtn', true);
    try {
      const res  = await fetch('/account/verify/' + _otpTarget + '/confirm', {
        method:  'POST',
        headers: _auth(),
        body:    JSON.stringify({ otp_code: otp }),
      });
      const data = await res.json();
      if (!res.ok) { _toast(data.detail || 'Invalid OTP', 'error'); return; }

      clearInterval(_otpTimer);
      document.getElementById('acctVerifyOTPBox').style.display = 'none';
      _setBadge(_otpTarget === 'email' ? 'acctEmailBadge' : 'acctPhoneBadge', true);
      if (_profile) {
        if (_otpTarget === 'email') _profile.email_verified = true;
        else                        _profile.phone_verified = true;
      }
      _toast((_otpTarget === 'email' ? 'Email' : 'Phone') + ' verified successfully!');

    } catch { _toast('Network error', 'error'); }
    finally  { _setBtn('acctConfirmOtpBtn', false, 'Confirm OTP'); }
  }

  function _cancelVerifyOTP() {
    clearInterval(_otpTimer);
    document.getElementById('acctVerifyOTPBox').style.display = 'none';
    _clearOTPBoxes();
  }

  // ── Save Basic ─────────────────────────────────────────────────────────────
  async function _saveBasic() {
    const body = {
      first_name:    document.getElementById('acctFirstName')?.value.trim(),
      last_name:     document.getElementById('acctLastName')?.value.trim(),
      display_name:  document.getElementById('acctDisplayName')?.value.trim(),
      bio:           document.getElementById('acctBio')?.value.trim(),
      dob:           document.getElementById('acctDob')?.value,
    };
    if (!body.first_name) { _toast('First name is required', 'error'); return; }
    _setBtn('acctSaveBasicBtn', true);
    await _apiSave('/account/profile/update', body, 'acctSaveBasicBtn', 'Save Changes', 'Personal info saved!');
    // Update sidebar
    const name = (body.first_name + ' ' + body.last_name).trim();
    _set('acctSidebarName', name, 'text');
    _refreshAvatar(name, _profile?.avatar_url);
    localStorage.setItem('kore_name', name);
    if (window.loadSidebarUser) loadSidebarUser();
  }

  // ── Save Contact ───────────────────────────────────────────────────────────
  async function _saveContact() {
    const body = {
      email: document.getElementById('acctEmail')?.value.trim(),
      phone: document.getElementById('acctPhone')?.value.trim(),
    };
    if (!body.email) { _toast('Email is required', 'error'); return; }
    _setBtn('acctSaveContactBtn', true);
    await _apiSave('/account/profile/update', body, 'acctSaveContactBtn', 'Save Contact', 'Contact info saved!');
    localStorage.setItem('kore_email', body.email);
    if (window.loadSidebarUser) loadSidebarUser();
  }

  // ── Save Address ───────────────────────────────────────────────────────────
  async function _saveAddress() {
    const body = {
      address: {
        street:  document.getElementById('acctStreet')?.value.trim(),
        city:    document.getElementById('acctCity')?.value.trim(),
        state:   document.getElementById('acctState')?.value.trim(),
        zip:     document.getElementById('acctZip')?.value.trim(),
        country: document.getElementById('acctCountry')?.value.trim(),
      }
    };
    _setBtn('acctSaveAddrBtn', true);
    await _apiSave('/account/profile/update', body, 'acctSaveAddrBtn', 'Save Address', 'Address saved!');
  }

  // ── Save Password ──────────────────────────────────────────────────────────
  async function _savePassword() {
    const pw  = document.getElementById('acctNewPw')?.value;
    const cpw = document.getElementById('acctConfirmPw')?.value;
    if (!pw || pw.length < 8) { _toast('Password must be at least 8 characters', 'error'); return; }
    if (pw !== cpw)           { _toast('Passwords do not match', 'error'); return; }

    const loginId = _profile?.login_id || localStorage.getItem('kore_login_id') || localStorage.getItem('kore_user_id');
    _setBtn('acctSavePwBtn', true);
    try {
      const res  = await fetch('/auth/set-password', {
        method:  'POST',
        headers: _auth(),
        body:    JSON.stringify({ login_id: loginId, password: pw }),
      });
      const data = await res.json();
      if (!res.ok) { _toast(data.detail || 'Failed to set password', 'error'); return; }
      _toast('Password set successfully!');
      document.getElementById('acctNewPw').value    = '';
      document.getElementById('acctConfirmPw').value = '';
      document.getElementById('acctPwStrengthWrap').style.display = 'none';
    } catch { _toast('Network error', 'error'); }
    finally  { _setBtn('acctSavePwBtn', false, 'Set Password'); }
  }

  // ── Save Professional ──────────────────────────────────────────────────────
  async function _saveProfessional() {
    const body = {
      job_title:  document.getElementById('acctJobTitle')?.value.trim(),
      company:    document.getElementById('acctCompany')?.value.trim(),
      industry:   document.getElementById('acctIndustry')?.value,
      years_exp:  document.getElementById('acctYearsExp')?.value,
      linkedin:   document.getElementById('acctLinkedIn')?.value.trim(),
      skills:     _skills,
      experience: _experience,
    };
    _setBtn('acctSaveProfBtn', true);
    await _apiSave('/account/profile/update', body, 'acctSaveProfBtn', 'Save Professional Info', 'Professional profile saved!');
  }

  // ── Generic API save helper ────────────────────────────────────────────────
  async function _apiSave(url, body, btnId, btnLabel, successMsg) {
    try {
      const res  = await fetch(url, {
        method:  'POST',
        headers: _auth(),
        body:    JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { _toast(data.detail || 'Save failed', 'error'); return; }
      if (_profile) Object.assign(_profile, body);
      _toast(successMsg);
    } catch { _toast('Network error', 'error'); }
    finally  { _setBtn(btnId, false, btnLabel); }
  }

  // ── Avatar upload ──────────────────────────────────────────────────────────
  function _triggerAvatarUpload() {
    document.getElementById('acctAvatarInput')?.click();
  }

  async function _uploadAvatar(input) {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) { _toast('Image must be under 2 MB', 'error'); return; }

    const fd = new FormData();
    fd.append('file', file);

    try {
      const res  = await fetch('/account/avatar/upload', {
        method:  'POST',
        headers: { 'Authorization': 'Bearer ' + _token() },
        body:    fd,
      });
      const data = await res.json();
      if (!res.ok) { _toast(data.detail || 'Upload failed', 'error'); return; }

      if (_profile) _profile.avatar_url = data.avatar_url;
      // Show preview immediately from local file
      const reader = new FileReader();
      reader.onload = e => {
        const el = document.getElementById('acctAvatarDisplay');
        if (el) el.innerHTML = `<img src="${e.target.result}" alt="Avatar">`;
      };
      reader.readAsDataURL(file);
      _toast('Profile photo updated!');
    } catch { _toast('Upload failed', 'error'); }
  }

  // ── Resume upload ──────────────────────────────────────────────────────────
  async function _handleResumeUpload(input) {
    const file = input.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { _toast('Resume must be under 5 MB', 'error'); return; }

    const zone  = document.getElementById('acctResumeZone');
    const label = document.getElementById('acctResumeLabel');
    if (label) label.textContent = 'Uploading…';

    const fd = new FormData();
    fd.append('file', file);

    try {
      const res  = await fetch('/account/resume/upload', {
        method:  'POST',
        headers: { 'Authorization': 'Bearer ' + _token() },
        body:    fd,
      });
      const data = await res.json();
      if (!res.ok) { _toast(data.detail || 'Upload failed', 'error'); if (label) label.textContent = 'Upload failed'; return; }

      if (zone)  zone.classList.add('has-file');
      if (label) label.textContent = '✓ ' + file.name;
      if (_profile) _profile.resume_name = file.name;
      _toast('Resume uploaded!');
    } catch {
      _toast('Upload failed', 'error');
      if (label) label.textContent = 'Click to upload Resume';
    }
  }

  // ── Password strength ──────────────────────────────────────────────────────
  function _checkPwStrength(val) {
    const wrap  = document.getElementById('acctPwStrengthWrap');
    const bar   = document.getElementById('acctPwStrengthBar');
    const label = document.getElementById('acctPwStrengthLabel');
    if (!wrap || !bar || !label) return;
    if (!val) { wrap.style.display = 'none'; return; }
    wrap.style.display = 'block';
    let score = 0;
    if (val.length >= 8)           score++;
    if (val.length >= 12)          score++;
    if (/[A-Z]/.test(val))         score++;
    if (/[0-9]/.test(val))         score++;
    if (/[^A-Za-z0-9]/.test(val)) score++;
    const levels = [
      { w:'20%',  bg:'var(--danger)',  txt:'Weak' },
      { w:'40%',  bg:'var(--danger)',  txt:'Weak' },
      { w:'60%',  bg:'var(--warning)', txt:'Fair' },
      { w:'80%',  bg:'var(--warning)', txt:'Good' },
      { w:'100%', bg:'var(--success)', txt:'Strong' },
    ];
    const lv = levels[Math.min(score, 4)];
    bar.style.width      = lv.w;
    bar.style.background = lv.bg;
    label.textContent    = lv.txt;
    label.style.color    = lv.bg;
  }

  // ── Copy Login ID ──────────────────────────────────────────────────────────
  function _copyLoginId() {
    const val = document.getElementById('acctLoginIdDisplay')?.value;
    if (!val) return;
    navigator.clipboard.writeText(val).then(() => _toast('Login ID copied!'));
  }

  // ── Load activity log ──────────────────────────────────────────────────────
  async function _loadActivity() {
    const container = document.getElementById('acctActivityList');
    if (!container) return;
    container.innerHTML = '<div style="text-align:center;padding:1.5rem;color:var(--text-muted);font-size:0.83rem;">Loading activity…</div>';

    try {
      const res  = await fetch('/account/activity', { headers: _auth() });
      if (!res.ok) throw new Error();
      const data = await res.json();
      const items = data.activity || [];
      if (!items.length) {
        container.innerHTML = '<div style="text-align:center;padding:1.5rem;color:var(--text-muted);font-size:0.83rem;">No activity records yet.</div>';
        return;
      }
      container.innerHTML = items.map(a => `
        <div class="acct-activity-item">
          <div class="acct-activity-dot" style="background:${a.type === 'logout' ? 'var(--warning)' : 'var(--accent-2)'};"></div>
          <div class="acct-activity-info">
            <div style="font-weight:600; font-size:0.83rem;">${_esc(a.action || 'Login')}</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">${_esc(a.ip || '—')} · ${_esc(a.device || 'Unknown device')}</div>
          </div>
          <div class="acct-activity-time">${_esc(a.timestamp ? new Date(a.timestamp).toLocaleString('en-IN') : '—')}</div>
        </div>
      `).join('');
    } catch {
      // Fallback: show fake demo data so UI isn't empty on unimplemented endpoint
      const now = Date.now();
      const demo = [
        { action:'Login', ip:'122.x.x.x', device:'Chrome / Windows', timestamp: new Date(now).toISOString() },
        { action:'Profile Update', ip:'122.x.x.x', device:'Chrome / Windows', timestamp: new Date(now - 36e5).toISOString() },
        { action:'Login', ip:'110.x.x.x', device:'Safari / iPhone', timestamp: new Date(now - 86400e3).toISOString() },
      ];
      container.innerHTML = demo.map(a => `
        <div class="acct-activity-item">
          <div class="acct-activity-dot"></div>
          <div class="acct-activity-info">
            <div style="font-weight:600; font-size:0.83rem;">${_esc(a.action)}</div>
            <div style="font-size:0.72rem; color:var(--text-muted);">${_esc(a.ip)} · ${_esc(a.device)}</div>
          </div>
          <div class="acct-activity-time">${new Date(a.timestamp).toLocaleString('en-IN')}</div>
        </div>
      `).join('') + '<div style="font-size:0.72rem;color:var(--text-muted);text-align:center;margin-top:8px;padding-top:8px;border-top:1px solid var(--border);">Connect /account/activity endpoint for live data</div>';
    }
  }

  // ── Delete Account ─────────────────────────────────────────────────────────
  function _confirmDelete() {
    const loginId = _profile?.login_id || localStorage.getItem('kore_login_id') || '';
    const confirmation = prompt(
      `⚠️ DANGER ZONE\n\nThis will permanently delete your account and all data.\n\nType your Login ID to confirm: ${loginId}`
    );
    if (!confirmation || confirmation.trim() !== loginId) {
      if (confirmation !== null) _toast('Login ID did not match. Account not deleted.', 'error');
      return;
    }
    _deleteAccount();
  }

  async function _deleteAccount() {
    try {
      const res  = await fetch('/account/delete', { method: 'POST', headers: _auth() });
      const data = await res.json();
      if (!res.ok) { _toast(data.detail || 'Delete failed', 'error'); return; }
      ['kore_token','kore_user_id','kore_name','kore_email','kore_login_id'].forEach(k => localStorage.removeItem(k));
      window.location.replace('/');
    } catch { _toast('Network error', 'error'); }
  }

  // ── Public API ─────────────────────────────────────────────────────────────
  async function open() {
    _buildModal();
    const modal = document.getElementById('acctModal');
    if (modal) modal.classList.add('open');
    _switchTab('personal');
    await _loadProfile();
  }

  function close() {
    const modal = document.getElementById('acctModal');
    if (modal) modal.classList.remove('open');
    clearInterval(_otpTimer);
  }

  return {
    open, close,
    _switchTab,
    _sendVerifyOTP, _confirmVerifyOTP, _cancelVerifyOTP,
    _saveBasic, _saveContact, _saveAddress, _savePassword, _saveProfessional,
    _triggerAvatarUpload, _uploadAvatar, _handleResumeUpload,
    _otpInput, _otpKeydown,
    _checkPwStrength, _copyLoginId,
    _addSkill, _removeSkill,
    _openAddExp, _saveExp, _removeExp,
    _confirmDelete,
  };
})();

window.AccountSettings = AccountSettings;
