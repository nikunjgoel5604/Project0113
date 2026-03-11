// ═══════════════════════════════════════════
// auth.js  —  Login / Register Logic
// Place in:  static/Js/auth.js
// Linked by: templates/index.html
// ═══════════════════════════════════════════

// ─────────────────────────────────────────
// REMOVED: Auto-redirect on page load.
// The old code was calling /auth/verify on every visit to index.html,
// which caused immediate redirect to /home if any token existed —
// even when the user wanted to log out and log back in.
// Auth check on the dashboard is handled by script.js inside home.html.
// ─────────────────────────────────────────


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
    setTimeout(() => { el.style.display = 'none'; }, 5000);
}

// FIX: originalLabel passed directly — no longer read from dataset.label,
// which was undefined at call-time and caused the button to go blank.
function setLoading(btn, textEl, loading, originalLabel) {
    btn.disabled = loading;
    textEl.innerHTML = loading
        ? '<span class="spinner"></span>'
        : originalLabel;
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
    const label    = btnText.textContent;




    if (!email || !password) {
        showAuthError('Please fill in all fields.');
        return;
    }

    setLoading(btn, btnText, true, label);

    try {
        const res  = await fetch('/auth/login', {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify({ email, password })
        });

        const data = await res.json();

        if (!res.ok) {
            showAuthError(data.detail || 'Login failed.');
            setLoading(btn, btnText, false, label);
            return;
        }

        localStorage.setItem('kore_token',   data.access_token);
        localStorage.setItem('kore_user_id', data.user_id);
        localStorage.setItem('kore_name',    data.full_name);
        localStorage.setItem('kore_email',   data.email);

        showAuthSuccess('Login successful — redirecting...');
        setTimeout(() => window.location.replace('/home'), 400);

    } catch (err) {
        showAuthError('Cannot reach server. Is the backend running?');
        setLoading(btn, btnText, false, label);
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
    const label     = btnText.textContent;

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

    setLoading(btn, btnText, true, label);

    try {
        const res  = await fetch('/auth/register', {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify({ full_name, email, password })
        });

        const data = await res.json();

        if (!res.ok) {
            showAuthError(data.detail || 'Registration failed.');
            setLoading(btn, btnText, false, label);
            return;
        }

        localStorage.setItem('kore_token',   data.access_token);
        localStorage.setItem('kore_user_id', data.user_id);
        localStorage.setItem('kore_name',    data.full_name);
        localStorage.setItem('kore_email',   data.email);

        showAuthSuccess('Account created — redirecting...');
        setTimeout(() => window.location.replace('/home'), 600);

    } catch (err) {
        showAuthError('Cannot reach server. Is the backend running?');
        setLoading(btn, btnText, false, label);
    }
}


// ─────────────────────────────────────────
// Wire up on DOM ready
// ─────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {

    const loginForm    = document.getElementById('loginForm');
    const registerForm = document.getElementById('registerForm');
    if (loginForm)    loginForm.addEventListener('submit', handleLogin);
    if (registerForm) registerForm.addEventListener('submit', handleRegister);


    // Password visibility toggles
    document.querySelectorAll('[data-toggle-pw]').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = document.getElementById(btn.getAttribute('data-toggle-pw'));
            if (!input) return;
            const isText  = input.type === 'text';
            input.type    = isText ? 'password' : 'text';
            btn.textContent = isText ? '👁' : '🙈';
        });
    });

    // Password strength meter
    const regPw = document.getElementById('regPassword');
    if (regPw) {
        regPw.addEventListener('input', () => {
            const v = regPw.value;
            let score = 0;
            if (v.length >= 6)  score++;
            if (v.length >= 10) score++;
            if (/[A-Z]/.test(v) && /[0-9]/.test(v)) score++;
            if (/[^A-Za-z0-9]/.test(v)) score++;
            const colors = ['', '#ff5252', '#ffd740', '#00e5ff', '#00e676'];
            for (let i = 1; i <= 4; i++) {
                const seg = document.getElementById('str' + i);
                if (seg) seg.style.background = i <= score ? colors[score] : 'var(--border)';
            }
        });
    }
});
