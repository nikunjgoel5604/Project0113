// ═══════════════════════════════════════════
// auth.js  —  Login / Register Logic
// Place in:  static/Js/auth.js
// Linked by: templates/index.html
// ═══════════════════════════════════════════

// ─────────────────────────────────────────
// If already logged in → skip to dashboard
// ─────────────────────────────────────────
(async () => {
    const token = localStorage.getItem('kore_token');
    if (!token) return;

    try {
        const res = await fetch('/auth/verify', {
            headers: { 'Authorization': 'Bearer ' + token }
        });
        if (res.ok) {
            window.location.replace('/home');
        }
    } catch (_) {
        // server down — stay on login page
    }
})();


// ─────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────
function showAuthError(msg) {
    const el = document.getElementById('authError');
    if (!el) return;
    el.textContent = msg;
    el.style.display = 'block';
    setTimeout(() => { el.style.display = 'none'; }, 5000);
}

function showAuthSuccess(msg) {
    const el = document.getElementById('authSuccess');
    if (!el) return;
    el.textContent = msg;
    el.style.display = 'block';
    // FIX 2: Added timeout to hide success message in case redirect fails
    setTimeout(() => { el.style.display = 'none'; }, 5000);
}

function setLoading(btn, textEl, loading) {
    btn.disabled = loading;
    textEl.innerHTML = loading
        // FIX 1: Changed 'auth-spinner' to 'spinner' to match the CSS class defined in index.html
        ? '<span class="spinner"></span>'
        : textEl.dataset.label;
}


// ─────────────────────────────────────────
// LOGIN
// ─────────────────────────────────────────
async function handleLogin(e) {
    e.preventDefault();

    const email    = document.getElementById('loginEmail')?.value?.trim();
    const password = document.getElementById('loginPassword')?.value;
    const btn      = document.getElementById('loginBtn');
    const btnText  = document.getElementById('loginBtnText');

    if (!email || !password) {
        showAuthError('Please fill in all fields.');
        return;
    }

    setLoading(btn, btnText, true);

    try {
        const res  = await fetch('/auth/login', {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify({ email, password })
        });

        const data = await res.json();

        if (!res.ok) {
            showAuthError(data.detail || 'Login failed.');
            setLoading(btn, btnText, false);
            return;
        }

        // ── Save session ──────────────────────────
        localStorage.setItem('kore_token',    data.access_token);
        localStorage.setItem('kore_user_id',  data.user_id);
        localStorage.setItem('kore_name',     data.full_name);
        localStorage.setItem('kore_email',    data.email);

        showAuthSuccess('Login successful — redirecting...');
        setTimeout(() => window.location.replace('/home'), 600);

    } catch (err) {
        showAuthError('Cannot reach server. Is the backend running?');
        setLoading(btn, btnText, false);
    }
}


// ─────────────────────────────────────────
// REGISTER
// ─────────────────────────────────────────
async function handleRegister(e) {
    e.preventDefault();

    const full_name = document.getElementById('regName')?.value?.trim();
    const email     = document.getElementById('regEmail')?.value?.trim();
    const password  = document.getElementById('regPassword')?.value;
    const confirm   = document.getElementById('regConfirm')?.value;
    const btn       = document.getElementById('registerBtn');
    const btnText   = document.getElementById('registerBtnText');

    // ── Client-side validation ────────────────
    if (!full_name || !email || !password || !confirm) {
        showAuthError('Please fill in all fields.');
        return;
    }
    if (password !== confirm) {
        showAuthError('Passwords do not match.');
        return;
    }
    if (password.length < 6) {
        showAuthError('Password must be at least 6 characters.');
        return;
    }

    setLoading(btn, btnText, true);

    try {
        const res  = await fetch('/auth/register', {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify({ full_name, email, password })
        });

        const data = await res.json();

        if (!res.ok) {
            showAuthError(data.detail || 'Registration failed.');
            setLoading(btn, btnText, false);
            return;
        }

        // ── Save session ──────────────────────────
        localStorage.setItem('kore_token',    data.access_token);
        localStorage.setItem('kore_user_id',  data.user_id);
        localStorage.setItem('kore_name',     data.full_name);
        localStorage.setItem('kore_email',    data.email);

        showAuthSuccess('Account created — redirecting...');
        setTimeout(() => window.location.replace('/home'), 600);

    } catch (err) {
        showAuthError('Cannot reach server. Is the backend running?');
        setLoading(btn, btnText, false);
    }
}


// ─────────────────────────────────────────
// Wire up forms on DOM ready
// ─────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {

    // Store button original labels for loading toggle
    const loginBtnText    = document.getElementById('loginBtnText');
    const registerBtnText = document.getElementById('registerBtnText');
    if (loginBtnText)    loginBtnText.dataset.label    = loginBtnText.textContent;
    if (registerBtnText) registerBtnText.dataset.label = registerBtnText.textContent;

    // Attach submit handlers
    const loginForm    = document.getElementById('loginForm');
    const registerForm = document.getElementById('registerForm');
    if (loginForm)    loginForm.addEventListener('submit', handleLogin);
    if (registerForm) registerForm.addEventListener('submit', handleRegister);

    // Password visibility toggles
    document.querySelectorAll('[data-toggle-pw]').forEach(btn => {
        btn.addEventListener('click', () => {
            const targetId = btn.getAttribute('data-toggle-pw');
            const input    = document.getElementById(targetId);
            if (!input) return;
            const isText   = input.type === 'text';
            input.type     = isText ? 'password' : 'text';
            btn.textContent = isText ? '👁' : '🙈';
        });
    });
});
