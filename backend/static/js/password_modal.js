/* ══════════════════════════════════════════════════════════════
   password_modal.js — Kore_data-ex  v7.0
   Place at: backend/static/Js/password_modal.js

   PURPOSE
   ───────
   Adds three new flows WITHOUT touching app.js or index.html logic:

   1. Set Password   — after OTP login/register the user can set a
                       password for faster future logins
   2. Password Login — email + password, no OTP required
   3. Forgot Password — email → OTP → new password

   HOW IT ATTACHES
   ───────────────
   index.html appends this script AFTER app.js.
   It injects a modal overlay into <body> at runtime.
   It hooks a "Set Password" link onto the existing success screen
   and a "Login with Password" + "Forgot Password" link onto the
   existing login screen — by appending elements, not touching HTML.

   ALL API CALLS GO TO THE 4 NEW FASTAPI ROUTES IN main.py v7.0
   ══════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  const API = '';   // same-origin, matches app.js

  /* ── Reuse app.js alert helpers if available, else define locally ── */
  function _alert(id, type, msg) {
    if (typeof showAlert === 'function') { showAlert(id, type, msg); return; }
    const el = document.getElementById(id);
    if (!el) return;
    el.className = `alert show alert-${type}`;
    el.innerHTML = `<span>${{error:'⚠️',success:'✅',info:'ℹ️'}[type]||''}</span> ${msg}`;
    el.style.display = 'flex';
  }

  /* ══════════════════════════════════════════════════════════════
     MODAL SHELL — injected once into <body>
  ══════════════════════════════════════════════════════════════ */

  function buildModal() {
    if (document.getElementById('pwdModal')) return; // already exists

    const modal = document.createElement('div');
    modal.id = 'pwdModal';
    modal.style.cssText = [
      'display:none',
      'position:fixed',
      'inset:0',
      'z-index:9999',
      'background:rgba(10,10,15,0.85)',
      'backdrop-filter:blur(8px)',
      'align-items:center',
      'justify-content:center',
      'padding:20px',
      'animation:fadeSlide 0.25s ease',
    ].join(';');

    modal.innerHTML = `
      <div style="
        background:var(--card);
        border:1px solid var(--border);
        border-radius:24px;
        padding:36px;
        width:100%;
        max-width:420px;
        position:relative;
        box-shadow:0 20px 60px rgba(0,0,0,0.5);
      ">
        <!-- Close -->
        <button onclick="pwdModal.close()" style="
          position:absolute;top:16px;right:16px;
          background:none;border:none;color:var(--muted);
          font-size:20px;cursor:pointer;line-height:1;
        ">✕</button>

        <!-- ── SCREEN: password-login ── -->
        <div class="pwd-screen" id="pwd-screen-login">
          <div class="screen-title">Login with Password</div>
          <div class="screen-sub">Use your email and password to sign in instantly.</div>
          <div id="alert-pwd-login" class="alert"></div>

          <div class="form-group">
            <label for="pwdLoginEmail">Email Address</label>
            <input type="email" id="pwdLoginEmail" placeholder="you@example.com" autocomplete="email">
          </div>
          <div class="form-group">
            <label for="pwdLoginPass">Password</label>
            <input type="password" id="pwdLoginPass" placeholder="Enter your password" autocomplete="current-password">
          </div>
          <button class="btn btn-primary" id="pwdLoginBtn" onclick="pwdModal.doPasswordLogin()">Sign In</button>
          <div class="small-link" style="margin-top:12px">
            Forgot your password?
            <a onclick="pwdModal.showScreen('pwd-screen-forgot')">Reset it</a>
          </div>
          <div class="small-link" style="margin-top:6px">
            No password yet?
            <a onclick="pwdModal.close(); switchTab && switchTab('login')">Use OTP login</a>
          </div>
        </div>

        <!-- ── SCREEN: forgot-password — enter email ── -->
        <div class="pwd-screen" id="pwd-screen-forgot" style="display:none">
          <div class="screen-title">Forgot Password</div>
          <div class="screen-sub">Enter your registered email. We'll send an OTP to reset your password.</div>
          <div id="alert-pwd-forgot" class="alert"></div>

          <div class="form-group">
            <label for="pwdForgotEmail">Registered Email</label>
            <input type="email" id="pwdForgotEmail" placeholder="you@example.com" autocomplete="email">
          </div>
          <button class="btn btn-primary" id="pwdForgotBtn" onclick="pwdModal.doForgotPassword()">Send OTP</button>
          <button class="btn btn-ghost" onclick="pwdModal.showScreen('pwd-screen-login')">← Back</button>
        </div>

        <!-- ── SCREEN: forgot-otp — enter OTP ── -->
        <div class="pwd-screen" id="pwd-screen-forgot-otp" style="display:none">
          <div class="screen-title">Enter OTP</div>
          <div class="screen-sub">A 6-digit code was sent to <strong id="pwdOtpTarget"></strong></div>

          <div class="otp-demo-box" id="pwdDemoBox" style="display:none">
            🔔 Demo Mode — OTP: <strong id="pwdDemoCode">------</strong>
            <small>In production this is sent via Email API</small>
          </div>

          <div id="alert-pwd-otp" class="alert"></div>

          <div class="otp-boxes" role="group" aria-label="Enter 6-digit OTP">
            <input class="otp-box" type="text" inputmode="numeric" maxlength="1"
                   id="potp1" aria-label="Digit 1"
                   oninput="pwdModal.potpInput(this,null,'potp2')"
                   onkeydown="pwdModal.potpKeydown(event,this,null,'potp2')">
            <input class="otp-box" type="text" inputmode="numeric" maxlength="1"
                   id="potp2" aria-label="Digit 2"
                   oninput="pwdModal.potpInput(this,'potp1','potp3')"
                   onkeydown="pwdModal.potpKeydown(event,this,'potp1','potp3')">
            <input class="otp-box" type="text" inputmode="numeric" maxlength="1"
                   id="potp3" aria-label="Digit 3"
                   oninput="pwdModal.potpInput(this,'potp2','potp4')"
                   onkeydown="pwdModal.potpKeydown(event,this,'potp2','potp4')">
            <input class="otp-box" type="text" inputmode="numeric" maxlength="1"
                   id="potp4" aria-label="Digit 4"
                   oninput="pwdModal.potpInput(this,'potp3','potp5')"
                   onkeydown="pwdModal.potpKeydown(event,this,'potp3','potp5')">
            <input class="otp-box" type="text" inputmode="numeric" maxlength="1"
                   id="potp5" aria-label="Digit 5"
                   oninput="pwdModal.potpInput(this,'potp4','potp6')"
                   onkeydown="pwdModal.potpKeydown(event,this,'potp4','potp6')">
            <input class="otp-box" type="text" inputmode="numeric" maxlength="1"
                   id="potp6" aria-label="Digit 6"
                   oninput="pwdModal.potpInput(this,'potp5',null)"
                   onkeydown="pwdModal.potpKeydown(event,this,'potp5',null)">
          </div>

          <div class="timer">Code expires in <span id="pwdCountdown">02:00</span></div>
          <div style="text-align:center;margin-top:8px">
            <button class="resend-link" id="pwdResendBtn" onclick="pwdModal.doResendOTP()">Resend OTP</button>
          </div>

          <button class="btn btn-primary" style="margin-top:16px" onclick="pwdModal.goToSetPassword()">
            Verify OTP &amp; Continue
          </button>
          <button class="btn btn-ghost" onclick="pwdModal.showScreen('pwd-screen-forgot')">← Back</button>
        </div>

        <!-- ── SCREEN: set new password ── -->
        <div class="pwd-screen" id="pwd-screen-reset" style="display:none">
          <div class="screen-title">Set New Password</div>
          <div class="screen-sub">Choose a strong password (min 8 characters).</div>
          <div id="alert-pwd-reset" class="alert"></div>

          <div class="form-group">
            <label for="pwdNewPass">New Password</label>
            <input type="password" id="pwdNewPass" placeholder="Min 8 characters" autocomplete="new-password"
                   oninput="pwdModal.checkStrength(this.value)">
          </div>

          <!-- Password strength bar -->
          <div id="pwdStrengthWrap" style="margin:-10px 0 16px;display:none">
            <div style="height:4px;border-radius:2px;background:var(--border);overflow:hidden">
              <div id="pwdStrengthBar" style="height:100%;width:0;transition:width 0.3s,background 0.3s"></div>
            </div>
            <div id="pwdStrengthLabel" style="font-size:11px;color:var(--muted);margin-top:4px"></div>
          </div>

          <div class="form-group">
            <label for="pwdConfirmPass">Confirm Password</label>
            <input type="password" id="pwdConfirmPass" placeholder="Re-enter password" autocomplete="new-password">
          </div>
          <button class="btn btn-primary" id="pwdResetBtn" onclick="pwdModal.doResetPassword()">Save Password</button>
          <button class="btn btn-ghost" onclick="pwdModal.showScreen('pwd-screen-forgot-otp')">← Back</button>
        </div>

        <!-- ── SCREEN: success ── -->
        <div class="pwd-screen" id="pwd-screen-done" style="display:none;text-align:center">
          <div class="success-icon" style="margin:0 auto 20px">✓</div>
          <div class="screen-title" id="pwdDoneTitle">Done!</div>
          <div class="screen-sub"  id="pwdDoneMsg">Your password has been saved.</div>
          <button class="btn btn-primary" style="margin-top:8px" onclick="pwdModal.close()">Close</button>
        </div>

      </div><!-- /inner card -->
    `;

    document.body.appendChild(modal);

    // Close on backdrop click
    modal.addEventListener('click', function (e) {
      if (e.target === modal) pwdModal.close();
    });
  }

  /* ══════════════════════════════════════════════════════════════
     TIMER for OTP screens inside the modal
  ══════════════════════════════════════════════════════════════ */

  let _timerInterval = null;
  let _timerSec      = 120;

  function startPwdTimer() {
    clearInterval(_timerInterval);
    _timerSec = 120;
    const resendBtn = document.getElementById('pwdResendBtn');
    if (resendBtn) resendBtn.classList.remove('visible');
    _tickPwdTimer();
    _timerInterval = setInterval(_tickPwdTimer, 1000);
  }

  function _tickPwdTimer() {
    _timerSec--;
    const m  = String(Math.floor(_timerSec / 60)).padStart(2, '0');
    const s  = String(_timerSec % 60).padStart(2, '0');
    const cd = document.getElementById('pwdCountdown');
    if (cd) cd.textContent = `${m}:${s}`;
    if (_timerSec <= 0) {
      clearInterval(_timerInterval);
      if (cd) cd.textContent = '00:00';
      const btn = document.getElementById('pwdResendBtn');
      if (btn) btn.classList.add('visible');
    }
  }

  /* ══════════════════════════════════════════════════════════════
     STATE
  ══════════════════════════════════════════════════════════════ */

  let _forgotLoginId = null;  // login_id returned by /auth/forgot-password
  let _forgotOTP     = null;  // entered OTP (6-digit string), validated before going to reset screen
  let _setLoginId    = null;  // login_id used for /auth/set-password (post-register flow)

  /* ══════════════════════════════════════════════════════════════
     PUBLIC API — window.pwdModal
  ══════════════════════════════════════════════════════════════ */

  window.pwdModal = {

    /* Open the modal at a specific screen */
    open(screenId) {
      buildModal();
      this.showScreen(screenId || 'pwd-screen-login');
      document.getElementById('pwdModal').style.display = 'flex';
    },

    close() {
      const m = document.getElementById('pwdModal');
      if (m) m.style.display = 'none';
      clearInterval(_timerInterval);
      // Clear all modal inputs on close for security
      ['pwdLoginEmail','pwdLoginPass','pwdForgotEmail',
       'pwdNewPass','pwdConfirmPass',
       'potp1','potp2','potp3','potp4','potp5','potp6']
        .forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
      ['alert-pwd-login','alert-pwd-forgot','alert-pwd-otp','alert-pwd-reset']
        .forEach(id => {
          const el = document.getElementById(id);
          if (el) { el.className = 'alert'; el.innerHTML = ''; }
        });
      const sw = document.getElementById('pwdStrengthWrap');
      if (sw) sw.style.display = 'none';
    },

    showScreen(id) {
      document.querySelectorAll('.pwd-screen').forEach(s => s.style.display = 'none');
      const target = document.getElementById(id);
      if (target) {
        target.style.display = 'block';
        target.style.animation = 'fadeSlide 0.25s ease';
      }
    },

    /* ── OTP input helpers (mirrors app.js logic) ── */
    potpInput(current, prevId, nextId) {
      const val = current.value.replace(/\D/g, '');
      current.value = val;
      current.classList.toggle('filled', val !== '');
      if (val && nextId) document.getElementById(nextId)?.focus();
    },

    potpKeydown(e, current, prevId, nextId) {
      if (e.key === 'Backspace' && !current.value && prevId)
        document.getElementById(prevId)?.focus();
      if (e.key === 'ArrowLeft'  && prevId) document.getElementById(prevId)?.focus();
      if (e.key === 'ArrowRight' && nextId) document.getElementById(nextId)?.focus();
      if (e.key === 'v' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        navigator.clipboard.readText().then(text => {
          const digits = text.replace(/\D/g, '').slice(0, 6);
          ['potp1','potp2','potp3','potp4','potp5','potp6'].forEach((id, i) => {
            if (digits[i]) {
              const el = document.getElementById(id);
              if (el) { el.value = digits[i]; el.classList.add('filled'); }
            }
          });
        }).catch(() => {});
      }
    },

    _getModalOTP() {
      return ['potp1','potp2','potp3','potp4','potp5','potp6']
        .map(id => document.getElementById(id)?.value || '')
        .join('');
    },

    _clearModalOTP() {
      ['potp1','potp2','potp3','potp4','potp5','potp6'].forEach(id => {
        const el = document.getElementById(id);
        if (el) { el.value = ''; el.classList.remove('filled'); }
      });
    },

    /* ── Password strength indicator ── */
    checkStrength(val) {
      const wrap  = document.getElementById('pwdStrengthWrap');
      const bar   = document.getElementById('pwdStrengthBar');
      const label = document.getElementById('pwdStrengthLabel');
      if (!wrap || !bar || !label) return;

      if (!val) { wrap.style.display = 'none'; return; }
      wrap.style.display = 'block';

      let score = 0;
      if (val.length >= 8)  score++;
      if (val.length >= 12) score++;
      if (/[A-Z]/.test(val)) score++;
      if (/[0-9]/.test(val)) score++;
      if (/[^A-Za-z0-9]/.test(val)) score++;

      const levels = [
        { w: '20%',  bg: 'var(--error)',   txt: 'Weak' },
        { w: '40%',  bg: 'var(--error)',   txt: 'Weak' },
        { w: '60%',  bg: '#f59e0b',        txt: 'Fair' },
        { w: '80%',  bg: '#f59e0b',        txt: 'Good' },
        { w: '100%', bg: 'var(--success)', txt: 'Strong' },
      ];
      const lv = levels[Math.min(score, 4)];
      bar.style.width      = lv.w;
      bar.style.background = lv.bg;
      label.textContent    = lv.txt;
      label.style.color    = lv.bg;
    },

    /* ─────────────────────────────────────────────────────────
       FLOW 1 — PASSWORD LOGIN
    ───────────────────────────────────────────────────────── */

    async doPasswordLogin() {
      const email = document.getElementById('pwdLoginEmail')?.value.trim();
      const pass  = document.getElementById('pwdLoginPass')?.value;

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return _alert('alert-pwd-login', 'error', 'Enter a valid email address.');
      if (!pass)
        return _alert('alert-pwd-login', 'error', 'Enter your password.');

      const btn = document.getElementById('pwdLoginBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Signing in…'; }

      try {
        const res  = await fetch(`${API}/auth/password-login`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ email, password: pass }),
        });
        const data = await res.json();

        if (!res.ok) {
          _alert('alert-pwd-login', 'error', data.detail || 'Login failed.');
          return;
        }

        // Store session — same keys as app.js
        localStorage.setItem('kore_token',   data.token);
        localStorage.setItem('kore_user_id', data.user_id   || '');
        localStorage.setItem('kore_name',    data.full_name || '');
        localStorage.setItem('kore_email',   data.email     || '');

        this.close();
        window.location.replace('/home');

      } catch {
        _alert('alert-pwd-login', 'error', 'Could not reach the server.');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Sign In'; }
      }
    },

    /* ─────────────────────────────────────────────────────────
       FLOW 2 — FORGOT PASSWORD (step 1: email → OTP)
    ───────────────────────────────────────────────────────── */

    async doForgotPassword() {
      const email = document.getElementById('pwdForgotEmail')?.value.trim();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
        return _alert('alert-pwd-forgot', 'error', 'Enter a valid email address.');

      const btn = document.getElementById('pwdForgotBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Sending OTP…'; }

      try {
        const res  = await fetch(`${API}/auth/forgot-password`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ email }),
        });
        const data = await res.json();

        if (!res.ok) {
          // "Email ID not registered with us." — exact server message shown verbatim
          _alert('alert-pwd-forgot', 'error', data.detail || 'Request failed.');
          return;
        }

        _forgotLoginId = data.login_id;
        const targetEl  = document.getElementById('pwdOtpTarget');
        const demoBox   = document.getElementById('pwdDemoBox');
        const demoCode  = document.getElementById('pwdDemoCode');

        if (targetEl)  targetEl.textContent  = data.sent_to;
        if (demoBox)   demoBox.style.display  = data.demo_otp ? 'block' : 'none';
        if (demoCode && data.demo_otp)  demoCode.textContent = data.demo_otp;

        this._clearModalOTP();
        this.showScreen('pwd-screen-forgot-otp');
        startPwdTimer();
        setTimeout(() => document.getElementById('potp1')?.focus(), 100);

      } catch {
        _alert('alert-pwd-forgot', 'error', 'Could not reach the server.');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Send OTP'; }
      }
    },

    /* ─────────────────────────────────────────────────────────
       FLOW 2 — FORGOT PASSWORD (step 2: validate OTP locally,
               move to set-password screen with OTP stored)
    ───────────────────────────────────────────────────────── */

    goToSetPassword() {
      const entered = this._getModalOTP();
      if (entered.length < 6)
        return _alert('alert-pwd-otp', 'error', 'Please enter all 6 digits.');

      _forgotOTP = entered;   // stored; sent with new password in doResetPassword()
      clearInterval(_timerInterval);
      this.showScreen('pwd-screen-reset');
    },

    /* ─────────────────────────────────────────────────────────
       FLOW 2 — FORGOT PASSWORD (step 3: OTP + new password)
    ───────────────────────────────────────────────────────── */

    async doResetPassword() {
      const newPass     = document.getElementById('pwdNewPass')?.value;
      const confirmPass = document.getElementById('pwdConfirmPass')?.value;

      if (!newPass || newPass.length < 8)
        return _alert('alert-pwd-reset', 'error', 'Password must be at least 8 characters.');
      if (newPass !== confirmPass)
        return _alert('alert-pwd-reset', 'error', 'Passwords do not match.');

      const btn = document.getElementById('pwdResetBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }

      try {
        const res  = await fetch(`${API}/auth/reset-password`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({
            login_id:     _forgotLoginId,
            otp_code:     _forgotOTP,
            new_password: newPass,
          }),
        });
        const data = await res.json();

        if (!res.ok) {
          _alert('alert-pwd-reset', 'error', data.detail || 'Reset failed.');
          return;
        }

        // Show success screen
        const titleEl = document.getElementById('pwdDoneTitle');
        const msgEl   = document.getElementById('pwdDoneMsg');
        if (titleEl) titleEl.textContent = 'Password Reset!';
        if (msgEl)   msgEl.textContent   = 'Your new password is saved. You can now log in with it.';
        this.showScreen('pwd-screen-done');

        // Clear state
        _forgotLoginId = null;
        _forgotOTP     = null;

      } catch {
        _alert('alert-pwd-reset', 'error', 'Could not reach the server.');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Save Password'; }
      }
    },

    /* ─────────────────────────────────────────────────────────
       FLOW 3 — SET PASSWORD (post-OTP login, optional)
       Called by the link injected onto the success screen
    ───────────────────────────────────────────────────────── */

    openSetPassword(loginId) {
      _setLoginId = loginId;
      buildModal();
      this.showScreen('pwd-screen-reset');
      // Swap button to call doSetPassword instead of doResetPassword
      const btn = document.getElementById('pwdResetBtn');
      if (btn) {
        btn.onclick = () => this.doSetPassword();
        btn.textContent = 'Set Password';
      }
      const backBtn = document.querySelector('#pwd-screen-reset .btn-ghost');
      if (backBtn) backBtn.style.display = 'none';
      document.getElementById('pwdModal').style.display = 'flex';
    },

    async doSetPassword() {
      const newPass     = document.getElementById('pwdNewPass')?.value;
      const confirmPass = document.getElementById('pwdConfirmPass')?.value;

      if (!newPass || newPass.length < 8)
        return _alert('alert-pwd-reset', 'error', 'Password must be at least 8 characters.');
      if (newPass !== confirmPass)
        return _alert('alert-pwd-reset', 'error', 'Passwords do not match.');

      const btn = document.getElementById('pwdResetBtn');
      if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }

      try {
        const res  = await fetch(`${API}/auth/set-password`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ login_id: _setLoginId, password: newPass }),
        });
        const data = await res.json();

        if (!res.ok) {
          _alert('alert-pwd-reset', 'error', data.detail || 'Could not save password.');
          return;
        }

        const titleEl = document.getElementById('pwdDoneTitle');
        const msgEl   = document.getElementById('pwdDoneMsg');
        if (titleEl) titleEl.textContent = 'Password Set!';
        if (msgEl)   msgEl.textContent   = 'Next time you can skip OTP and log in with email + password.';
        this.showScreen('pwd-screen-done');
        _setLoginId = null;

      } catch {
        _alert('alert-pwd-reset', 'error', 'Could not reach the server.');
      } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Set Password'; }
      }
    },

    /* ─────────────────────────────────────────────────────────
       RESEND OTP (inside modal forgot-otp screen)
    ───────────────────────────────────────────────────────── */

    async doResendOTP() {
      if (!_forgotLoginId) return;
      try {
        const res  = await fetch(`${API}/auth/resend-otp`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ login_id: _forgotLoginId }),
        });
        const data = await res.json();
        if (!res.ok) {
          _alert('alert-pwd-otp', 'error', data.detail || 'Could not resend OTP.');
          return;
        }
        if (data.demo_otp) {
          const codeEl = document.getElementById('pwdDemoCode');
          if (codeEl) codeEl.textContent = data.demo_otp;
        }
        this._clearModalOTP();
        _alert('alert-pwd-otp', 'info', 'A fresh OTP has been sent.');
        startPwdTimer();
      } catch {
        _alert('alert-pwd-otp', 'error', 'Could not reach the server.');
      }
    },
  };

  /* ══════════════════════════════════════════════════════════════
     HOOK LINKS ONTO EXISTING SCREENS (no HTML changes)
     Runs after DOM is ready.
  ══════════════════════════════════════════════════════════════ */

  function injectLinks() {
    /* 1. Login screen — "Login with Password" + "Forgot Password" */
    const loginScreen = document.getElementById('screen-login');
    if (loginScreen && !loginScreen.querySelector('.pwd-login-link')) {
      const div = document.createElement('div');
      div.className = 'small-link pwd-login-link';
      div.style.marginTop = '6px';
      div.innerHTML = `
        Have a password?
        <a onclick="pwdModal.open('pwd-screen-login')">Login with Password</a>
        &nbsp;·&nbsp;
        <a onclick="pwdModal.open('pwd-screen-forgot')">Forgot Password?</a>
      `;
      // Insert before the "Don't have an account?" link
      const existingLink = loginScreen.querySelector('.small-link');
      if (existingLink) loginScreen.insertBefore(div, existingLink);
      else loginScreen.appendChild(div);
    }

    /* 2. Success screen — "Set a Password" (only for login flow, once per page) */
    const successScreen = document.getElementById('screen-success');
    if (successScreen && !successScreen.querySelector('.pwd-set-link')) {
      const div = document.createElement('div');
      div.className = 'small-link pwd-set-link';
      div.style.marginTop = '10px';
      div.innerHTML = `
        <a onclick="
          const lid = localStorage.getItem('kore_login_id') || document.getElementById('displayLoginID')?.textContent;
          if (lid) pwdModal.openSetPassword(lid);
          else pwdModal.open('pwd-screen-login');
        ">🔒 Set a Password for faster login</a>
      `;
      const continueBtn = successScreen.querySelector('.btn-primary');
      if (continueBtn) successScreen.insertBefore(div, continueBtn);
      else successScreen.appendChild(div);
    }
  }

  /* Patch goToDashboard to also store login_id in localStorage */
  const _origGTD = window.goToDashboard;
  window.goToDashboard = function () {
    const lid = window.currentLoginID;
    if (lid) localStorage.setItem('kore_login_id', lid);
    if (typeof _origGTD === 'function') _origGTD();
    else window.location.replace('/home');
  };

  /* Run after DOM is ready */
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', injectLinks);
  } else {
    injectLinks();
  }

})();
