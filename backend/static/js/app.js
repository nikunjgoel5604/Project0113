/* ══════════════════════════════════════════════════════════════
   app.js — Kore_data-ex  v8.0
   Place at: backend/static/Js/app.js

   AUTH FLOW
   ─────────
   REGISTER  → form → OTP verify → Set Password → show Login ID → Login
   LOGIN     → Login ID + Password  (default)
             → "Login with OTP" → OTP → Dashboard
   FORGOT PW → Login ID → choose Email/Phone → OTP → New Password → Login
   ══════════════════════════════════════════════════════════════ */

// Already logged in — skip this page
if (localStorage.getItem('kore_token')) {
  window.location.replace('/home');
}

const API = '';

// Shared state
let currentFlow         = null;   // 'register' | 'otp-login'
let currentLoginID      = null;
let currentRegMethod    = 'email';
let currentForgotMethod = 'email';

// Timers
let timerInterval       = null;
let timerSeconds        = 120;
let forgotTimerInterval = null;
let forgotTimerSeconds  = 120;


/* ══════════════════════════════════════════════════════════════
   SCREEN & TAB HELPERS
══════════════════════════════════════════════════════════════ */

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  const el = document.getElementById(id);
  if (el) el.classList.add('active');
}

function hideTabs() {
  const t = document.getElementById('authTabs');
  if (t) t.style.display = 'none';
}

function showTabs() {
  const t = document.getElementById('authTabs');
  if (t) t.style.display = 'flex';
}

function switchTab(tab) {
  showTabs();
  document.querySelectorAll('.tab-btn').forEach((b, i) =>
    b.classList.toggle('active',
      (tab === 'login' && i === 0) || (tab === 'register' && i === 1))
  );
  showScreen(tab === 'login' ? 'screen-login' : 'screen-register');
  clearAlerts();
}

function clearAlerts() {
  document.querySelectorAll('.alert').forEach(a => {
    a.classList.remove('show', 'alert-error', 'alert-success', 'alert-info');
    a.innerHTML = '';
  });
}

function showAlert(id, type, msg) {
  const el = document.getElementById(id);
  if (!el) return;
  const icons = { error: '⚠️', success: '✅', info: 'ℹ️' };
  el.className = 'alert show alert-' + type;
  el.innerHTML = '<span>' + (icons[type] || '') + '</span> ' + msg;
}

function setLoading(sel, loading) {
  const btn = document.querySelector(sel);
  if (!btn) return;
  btn.disabled = loading;
  if (loading) {
    btn._orig = btn.textContent;
    btn.textContent = 'Please wait…';
    btn.style.opacity = '0.7';
  } else {
    btn.textContent = btn._orig || btn.textContent;
    btn.style.opacity = '';
  }
}

function gotoLoginPage() {
  clearAlerts();
  const pw = document.getElementById('loginPassword');
  if (pw) pw.value = '';
  switchTab('login');
}

function gotoOTPLoginForm() {
  hideTabs();
  clearAlerts();
  showScreen('screen-login-otp-form');
}

function gotoForgotStep1() {
  hideTabs();
  clearAlerts();
  showScreen('screen-forgot-step1');
}


/* ══════════════════════════════════════════════════════════════
   OTP INPUT BOXES
══════════════════════════════════════════════════════════════ */

function otpInput(current, prevId, nextId) {
  var val = current.value.replace(/\D/g, '');
  current.value = val;
  current.classList.toggle('filled', val !== '');
  if (val && nextId) document.getElementById(nextId) && document.getElementById(nextId).focus();
}

function otpKeydown(e, current, prevId, nextId) {
  if (e.key === 'Backspace' && !current.value && prevId)
    document.getElementById(prevId) && document.getElementById(prevId).focus();
  if (e.key === 'ArrowLeft'  && prevId) document.getElementById(prevId) && document.getElementById(prevId).focus();
  if (e.key === 'ArrowRight' && nextId) document.getElementById(nextId) && document.getElementById(nextId).focus();
  if (e.key === 'v' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    var isForgot = current.id.startsWith('f');
    var ids = isForgot
      ? ['fotp1','fotp2','fotp3','fotp4','fotp5','fotp6']
      : ['otp1','otp2','otp3','otp4','otp5','otp6'];
    navigator.clipboard.readText().then(function(text) {
      var digits = text.replace(/\D/g, '').slice(0, 6);
      ids.forEach(function(id, i) {
        if (digits[i]) {
          var el = document.getElementById(id);
          if (el) { el.value = digits[i]; el.classList.add('filled'); }
        }
      });
    }).catch(function() {});
  }
}

function getOTP(prefix) {
  return [1,2,3,4,5,6]
    .map(function(i) { return (document.getElementById(prefix + i) || {}).value || ''; })
    .join('');
}

function clearOTPBoxes(prefix) {
  [1,2,3,4,5,6].forEach(function(i) {
    var el = document.getElementById(prefix + i);
    if (el) { el.value = ''; el.classList.remove('filled'); }
  });
}


/* ══════════════════════════════════════════════════════════════
   TIMERS
══════════════════════════════════════════════════════════════ */

function startTimer() {
  clearInterval(timerInterval);
  timerSeconds = 120;
  var btn = document.getElementById('resendBtn');
  if (btn) btn.classList.remove('visible');
  _tickTimer();
  timerInterval = setInterval(_tickTimer, 1000);
}

function _tickTimer() {
  timerSeconds--;
  var m = String(Math.floor(timerSeconds / 60)).padStart(2, '0');
  var s = String(timerSeconds % 60).padStart(2, '0');
  var cd = document.getElementById('countdown');
  if (cd) cd.textContent = m + ':' + s;
  if (timerSeconds <= 0) {
    clearInterval(timerInterval);
    if (cd) cd.textContent = '00:00';
    var btn = document.getElementById('resendBtn');
    if (btn) btn.classList.add('visible');
  }
}

function startForgotTimer() {
  clearInterval(forgotTimerInterval);
  forgotTimerSeconds = 120;
  var btn = document.getElementById('forgotResendBtn');
  if (btn) btn.classList.remove('visible');
  _tickForgotTimer();
  forgotTimerInterval = setInterval(_tickForgotTimer, 1000);
}

function _tickForgotTimer() {
  forgotTimerSeconds--;
  var m = String(Math.floor(forgotTimerSeconds / 60)).padStart(2, '0');
  var s = String(forgotTimerSeconds % 60).padStart(2, '0');
  var cd = document.getElementById('forgotCountdown');
  if (cd) cd.textContent = m + ':' + s;
  if (forgotTimerSeconds <= 0) {
    clearInterval(forgotTimerInterval);
    if (cd) cd.textContent = '00:00';
    var btn = document.getElementById('forgotResendBtn');
    if (btn) btn.classList.add('visible');
  }
}


/* ══════════════════════════════════════════════════════════════
   PASSWORD STRENGTH METER
══════════════════════════════════════════════════════════════ */

function checkStrength(val, barId, labelId, wrapId) {
  var wrap  = document.getElementById(wrapId);
  var bar   = document.getElementById(barId);
  var label = document.getElementById(labelId);
  if (!wrap || !bar || !label) return;
  if (!val) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'block';
  var score = 0;
  if (val.length >= 8)           score++;
  if (val.length >= 12)          score++;
  if (/[A-Z]/.test(val))         score++;
  if (/[0-9]/.test(val))         score++;
  if (/[^A-Za-z0-9]/.test(val)) score++;
  var levels = [
    { w: '20%',  bg: 'var(--error)',   txt: 'Weak' },
    { w: '40%',  bg: 'var(--error)',   txt: 'Weak' },
    { w: '60%',  bg: '#f59e0b',        txt: 'Fair' },
    { w: '80%',  bg: '#f59e0b',        txt: 'Good' },
    { w: '100%', bg: 'var(--success)', txt: 'Strong' },
  ];
  var lv = levels[Math.min(score, 4)];
  bar.style.width      = lv.w;
  bar.style.background = lv.bg;
  label.textContent    = lv.txt;
  label.style.color    = lv.bg;
}


/* ══════════════════════════════════════════════════════════════
   FLOW A — PASSWORD LOGIN
   POST /auth/password-login
══════════════════════════════════════════════════════════════ */

async function handlePasswordLogin() {
  var identifier = (document.getElementById('loginIdentifier') || {}).value;
  identifier = identifier ? identifier.trim() : '';
  var password = (document.getElementById('loginPassword') || {}).value || '';

  if (!identifier) return showAlert('alert-login', 'error', 'Enter your Login ID.');
  if (!password)   return showAlert('alert-login', 'error', 'Enter your password.');

  setLoading('#screen-login .btn-primary', true);
  try {
    var res  = await fetch(API + '/auth/password-login', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ identifier: identifier, password: password }),
    });
    var data = await res.json();

    if (!res.ok) return showAlert('alert-login', 'error', data.detail || 'Login failed.');

    localStorage.setItem('kore_token',    data.token      || '');
    localStorage.setItem('kore_user_id',  data.user_id    || '');
    localStorage.setItem('kore_name',     data.full_name  || '');
    localStorage.setItem('kore_email',    data.email      || '');
    localStorage.setItem('kore_login_id', data.login_id   || '');

    window.location.replace('/home');

  } catch(err) {
    showAlert('alert-login', 'error', 'Could not reach the server.');
  } finally {
    setLoading('#screen-login .btn-primary', false);
  }
}


/* ══════════════════════════════════════════════════════════════
   FLOW B — OTP LOGIN
   POST /auth/login-request  then  POST /auth/verify-otp
══════════════════════════════════════════════════════════════ */

async function handleOTPLoginRequest() {
  var identifier = (document.getElementById('otpLoginIdentifier') || {}).value;
  identifier = identifier ? identifier.trim() : '';
  var email = (document.getElementById('otpLoginEmail') || {}).value;
  email = email ? email.trim() : '';

  if (!identifier && !email)
    return showAlert('alert-login-otp', 'error', 'Enter your Login ID or email address.');

  setLoading('#screen-login-otp-form .btn-primary', true);
  try {
    var res  = await fetch(API + '/auth/login-request', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ identifier: identifier, contact: email, otp_method: 'email' }),
    });
    var data = await res.json();

    if (!res.ok) return showAlert('alert-login-otp', 'error', data.detail || 'Request failed.');

    currentLoginID = data.login_id;
    currentFlow    = 'otp-login';
    launchOTPScreen(data.sent_to, data.demo_otp || null);

  } catch(err) {
    showAlert('alert-login-otp', 'error', 'Could not reach the server.');
  } finally {
    setLoading('#screen-login-otp-form .btn-primary', false);
  }
}


/* ══════════════════════════════════════════════════════════════
   FLOW C — REGISTER
   POST /auth/register  then OTP then Set Password
══════════════════════════════════════════════════════════════ */

function selectRegMethod(method) {
  if (method === 'phone') return;
  currentRegMethod = method;
  var btn = document.getElementById('regEmailBtn');
  if (btn) btn.classList.toggle('selected', method === 'email');
}

async function handleRegisterRequest() {
  var firstName = (document.getElementById('regFirstName') || {}).value;
  firstName = firstName ? firstName.trim() : '';
  var lastName  = (document.getElementById('regLastName')  || {}).value;
  lastName = lastName ? lastName.trim() : '';
  var email = (document.getElementById('regEmail') || {}).value;
  email = email ? email.trim() : '';
  var phone = (document.getElementById('regPhone') || {}).value;
  phone = phone ? phone.trim() : '';

  if (!firstName)
    return showAlert('alert-register', 'error', 'First name is required.');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    return showAlert('alert-register', 'error', 'Enter a valid email address.');
  if (!phone || phone.length < 7)
    return showAlert('alert-register', 'error', 'Enter a valid phone number.');

  setLoading('#screen-register .btn-primary', true);
  try {
    var res  = await fetch(API + '/auth/register', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        first_name: firstName, last_name: lastName,
        email: email, phone: phone, otp_method: 'email',
      }),
    });
    var data = await res.json();

    if (!res.ok) return showAlert('alert-register', 'error', data.detail || 'Registration failed.');

    currentLoginID = data.login_id;
    currentFlow    = 'register';
    launchOTPScreen(data.sent_to, data.demo_otp || null);

  } catch(err) {
    showAlert('alert-register', 'error', 'Could not reach the server.');
  } finally {
    setLoading('#screen-register .btn-primary', false);
  }
}


/* ══════════════════════════════════════════════════════════════
   OTP SCREEN LAUNCHER
══════════════════════════════════════════════════════════════ */

function launchOTPScreen(sentTo, demoOtp) {
  hideTabs();
  var otpTarget = document.getElementById('otpTarget');
  var demoBox   = document.getElementById('otpDemoBox');
  var demoCode  = document.getElementById('otpDemoCode');
  if (otpTarget) otpTarget.textContent = sentTo;
  if (demoBox)   demoBox.style.display = demoOtp ? 'block' : 'none';
  if (demoCode && demoOtp) demoCode.textContent = demoOtp;
  clearOTPBoxes('otp');
  clearAlerts();
  showScreen('screen-otp');
  startTimer();
  setTimeout(function() {
    var el = document.getElementById('otp1');
    if (el) el.focus();
  }, 100);
}


/* ══════════════════════════════════════════════════════════════
   VERIFY OTP — register and otp-login
   POST /auth/verify-otp
══════════════════════════════════════════════════════════════ */

async function handleVerifyOTP() {
  var entered = getOTP('otp');
  if (entered.length < 6)
    return showAlert('alert-otp', 'error', 'Please enter all 6 digits.');

  try {
    var res  = await fetch(API + '/auth/verify-otp', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ login_id: currentLoginID, otp_code: entered }),
    });
    var data = await res.json();

    if (!res.ok) return showAlert('alert-otp', 'error', data.detail || 'Verification failed.');

    clearInterval(timerInterval);

    if (currentFlow === 'register') {
      // Go to set password screen
      showScreen('screen-set-password');
      var el = document.getElementById('setPassword');
      if (el) el.focus();

    } else if (currentFlow === 'otp-login') {
      // Store session and go to dashboard
      if (data.token) {
        localStorage.setItem('kore_token',    data.token     || '');
        localStorage.setItem('kore_user_id',  data.user_id   || '');
        localStorage.setItem('kore_name',     data.full_name || '');
        localStorage.setItem('kore_email',    data.email     || '');
        localStorage.setItem('kore_login_id', data.login_id  || '');
      }
      window.location.replace('/home');
    }

  } catch(err) {
    showAlert('alert-otp', 'error', 'Could not reach the server.');
  }
}


/* ══════════════════════════════════════════════════════════════
   RESEND OTP
   POST /auth/resend-otp
══════════════════════════════════════════════════════════════ */

async function resendOTP() {
  try {
    var res  = await fetch(API + '/auth/resend-otp', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ login_id: currentLoginID }),
    });
    var data = await res.json();
    if (!res.ok) return showAlert('alert-otp', 'error', data.detail || 'Could not resend OTP.');
    if (data.demo_otp) {
      var el = document.getElementById('otpDemoCode');
      if (el) el.textContent = data.demo_otp;
    }
    clearOTPBoxes('otp');
    clearAlerts();
    showAlert('alert-otp', 'info', 'A fresh OTP has been sent.');
    startTimer();
  } catch(err) {
    showAlert('alert-otp', 'error', 'Could not reach the server.');
  }
}


/* ══════════════════════════════════════════════════════════════
   GO BACK from OTP screen
══════════════════════════════════════════════════════════════ */

function goBack() {
  clearInterval(timerInterval);
  if (currentFlow === 'register') {
    showTabs();
    switchTab('register');
  } else if (currentFlow === 'otp-login') {
    hideTabs();
    showScreen('screen-login-otp-form');
  } else {
    showTabs();
    switchTab('login');
  }
  clearAlerts();
}


/* ══════════════════════════════════════════════════════════════
   SET PASSWORD (after registration OTP verified)
   POST /auth/set-password
══════════════════════════════════════════════════════════════ */

async function handleSetPassword() {
  var password = (document.getElementById('setPassword') || {}).value || '';
  var confirm  = (document.getElementById('setPasswordConfirm') || {}).value || '';

  if (!password || password.length < 8)
    return showAlert('alert-set-password', 'error', 'Password must be at least 8 characters.');
  if (password !== confirm)
    return showAlert('alert-set-password', 'error', 'Passwords do not match.');

  setLoading('#screen-set-password .btn-primary', true);
  try {
    var res  = await fetch(API + '/auth/set-password', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ login_id: currentLoginID, password: password }),
    });
    var data = await res.json();

    if (!res.ok) return showAlert('alert-set-password', 'error', data.detail || 'Failed to set password.');

    var idEl = document.getElementById('displayLoginID');
    if (idEl) idEl.textContent = currentLoginID;
    showScreen('screen-reg-success');

  } catch(err) {
    showAlert('alert-set-password', 'error', 'Could not reach the server.');
  } finally {
    setLoading('#screen-set-password .btn-primary', false);
  }
}


/* ══════════════════════════════════════════════════════════════
   FORGOT PASSWORD — STEP 1: Validate Login ID exists
   POST /auth/forgot-password/check
══════════════════════════════════════════════════════════════ */

async function handleForgotStep1() {
  var loginId = (document.getElementById('forgotLoginID') || {}).value;
  loginId = loginId ? loginId.trim() : '';
  if (!loginId) return showAlert('alert-forgot-step1', 'error', 'Enter your Login ID.');

  setLoading('#screen-forgot-step1 .btn-primary', true);
  try {
    var res  = await fetch(API + '/auth/forgot-password/check', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ login_id: loginId }),
    });
    var data = await res.json();

    if (!res.ok) return showAlert('alert-forgot-step1', 'error', data.detail || 'Login ID not found.');

    currentLoginID = loginId;
    showScreen('screen-forgot-step2');

  } catch(err) {
    showAlert('alert-forgot-step1', 'error', 'Could not reach the server.');
  } finally {
    setLoading('#screen-forgot-step1 .btn-primary', false);
  }
}


/* ══════════════════════════════════════════════════════════════
   FORGOT PASSWORD — STEP 2: Send OTP
   POST /auth/forgot-password/send-otp
══════════════════════════════════════════════════════════════ */

function selectForgotMethod(method) {
  if (method === 'phone') return;
  currentForgotMethod = method;
  var eb = document.getElementById('forgotEmailBtn');
  if (eb) eb.classList.toggle('selected', method === 'email');
  var eg = document.getElementById('forgotEmailGroup');
  var pg = document.getElementById('forgotPhoneGroup');
  if (eg) eg.style.display = method === 'email' ? '' : 'none';
  if (pg) pg.style.display = method === 'phone' ? '' : 'none';
}

async function handleForgotStep2() {
  var contact = '';
  if (currentForgotMethod === 'email') {
    contact = (document.getElementById('forgotEmail') || {}).value || '';
    contact = contact.trim();
    if (!contact || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact))
      return showAlert('alert-forgot-step2', 'error', 'Enter your registered email address.');
  } else {
    contact = (document.getElementById('forgotPhone') || {}).value || '';
    contact = contact.trim();
    if (!contact) return showAlert('alert-forgot-step2', 'error', 'Enter your registered phone number.');
  }

  setLoading('#screen-forgot-step2 .btn-primary', true);
  try {
    var res  = await fetch(API + '/auth/forgot-password/send-otp', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        login_id: currentLoginID,
        method:   currentForgotMethod,
        contact:  contact,
      }),
    });
    var data = await res.json();

    if (!res.ok) return showAlert('alert-forgot-step2', 'error', data.detail || 'Failed to send OTP.');

    var targetEl = document.getElementById('forgotOtpTarget');
    var demoBox  = document.getElementById('forgotDemoBox');
    var demoCode = document.getElementById('forgotDemoCode');
    if (targetEl)             targetEl.textContent = data.sent_to;
    if (demoBox)              demoBox.style.display = data.demo_otp ? 'block' : 'none';
    if (demoCode && data.demo_otp) demoCode.textContent = data.demo_otp;

    clearOTPBoxes('fotp');
    clearAlerts();
    showScreen('screen-forgot-otp');
    startForgotTimer();
    setTimeout(function() {
      var el = document.getElementById('fotp1');
      if (el) el.focus();
    }, 100);

  } catch(err) {
    showAlert('alert-forgot-step2', 'error', 'Could not reach the server.');
  } finally {
    setLoading('#screen-forgot-step2 .btn-primary', false);
  }
}


/* ══════════════════════════════════════════════════════════════
   FORGOT PASSWORD — STEP 3: Verify OTP
   POST /auth/forgot-password/verify-otp
══════════════════════════════════════════════════════════════ */

async function handleForgotOTPVerify() {
  var entered = getOTP('fotp');
  if (entered.length < 6)
    return showAlert('alert-forgot-otp', 'error', 'Please enter all 6 digits.');

  try {
    var res  = await fetch(API + '/auth/forgot-password/verify-otp', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ login_id: currentLoginID, otp_code: entered }),
    });
    var data = await res.json();

    if (!res.ok) return showAlert('alert-forgot-otp', 'error', data.detail || 'Invalid OTP.');

    clearInterval(forgotTimerInterval);
    showScreen('screen-forgot-newpw');
    var el = document.getElementById('forgotNewPw');
    if (el) el.focus();

  } catch(err) {
    showAlert('alert-forgot-otp', 'error', 'Could not reach the server.');
  }
}


async function resendForgotOTP() {
  var contact = '';
  if (currentForgotMethod === 'email') {
    contact = (document.getElementById('forgotEmail') || {}).value || '';
    contact = contact.trim();
  } else {
    contact = (document.getElementById('forgotPhone') || {}).value || '';
    contact = contact.trim();
  }

  try {
    var res  = await fetch(API + '/auth/forgot-password/send-otp', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        login_id: currentLoginID,
        method:   currentForgotMethod,
        contact:  contact,
      }),
    });
    var data = await res.json();
    if (!res.ok) return showAlert('alert-forgot-otp', 'error', data.detail || 'Could not resend.');
    if (data.demo_otp) {
      var el = document.getElementById('forgotDemoCode');
      if (el) el.textContent = data.demo_otp;
    }
    clearOTPBoxes('fotp');
    clearAlerts();
    showAlert('alert-forgot-otp', 'info', 'A fresh OTP has been sent.');
    startForgotTimer();
  } catch(err) {
    showAlert('alert-forgot-otp', 'error', 'Could not reach the server.');
  }
}


/* ══════════════════════════════════════════════════════════════
   FORGOT PASSWORD — STEP 4: Save new password
   POST /auth/reset-password
══════════════════════════════════════════════════════════════ */

async function handleForgotNewPassword() {
  var password = (document.getElementById('forgotNewPw')      || {}).value || '';
  var confirm  = (document.getElementById('forgotConfirmPw')  || {}).value || '';

  if (!password || password.length < 8)
    return showAlert('alert-forgot-newpw', 'error', 'Password must be at least 8 characters.');
  if (password !== confirm)
    return showAlert('alert-forgot-newpw', 'error', 'Passwords do not match.');

  setLoading('#screen-forgot-newpw .btn-primary', true);
  try {
    var res  = await fetch(API + '/auth/reset-password', {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ login_id: currentLoginID, new_password: password }),
    });
    var data = await res.json();

    if (!res.ok) return showAlert('alert-forgot-newpw', 'error', data.detail || 'Reset failed.');

    showScreen('screen-forgot-success');

  } catch(err) {
    showAlert('alert-forgot-newpw', 'error', 'Could not reach the server.');
  } finally {
    setLoading('#screen-forgot-newpw .btn-primary', false);
  }
}


/* ══════════════════════════════════════════════════════════════
   INIT
══════════════════════════════════════════════════════════════ */
selectRegMethod('email');
selectForgotMethod('email');
