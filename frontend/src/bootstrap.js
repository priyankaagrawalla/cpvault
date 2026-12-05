import '@tabler/icons-webfont/dist/tabler-icons.min.css';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { api, setToken, setStoredUser, getToken, getStoredUser } from './api.js';

window.marked = marked;
window.DOMPurify = DOMPurify;

window.api = api;
window.setAuthToken = setToken;
window.setAuthUser = setStoredUser;
window.getAuthToken = getToken;
window.getAuthUser = getStoredUser;

let pendingResetToken = null;

function showAuthError(msg, kind = 'error') {
  const el = document.getElementById('auth-error');
  if (!el) return;
  el.textContent = msg || '';
  el.style.color = kind === 'ok' ? 'var(--green)' : '';
}

function hideAllAuthForms() {
  ['auth-form-login', 'auth-form-register', 'auth-form-forgot', 'auth-form-reset'].forEach((id) => {
    document.getElementById(id)?.classList.add('hidden');
  });
}

window.showLogin = function () {
  hideAllAuthForms();
  document.getElementById('auth-form-login')?.classList.remove('hidden');
  document.getElementById('auth-sub').textContent = 'Sign in to sync your progress';
  showAuthError('');
};

window.showRegister = function () {
  hideAllAuthForms();
  document.getElementById('auth-form-register')?.classList.remove('hidden');
  document.getElementById('auth-sub').textContent = 'Create your CP Vault account';
  showAuthError('');
};

window.showForgotPassword = function () {
  hideAllAuthForms();
  document.getElementById('auth-form-forgot')?.classList.remove('hidden');
  document.getElementById('auth-sub').textContent = 'Reset your password';
  document.getElementById('forgot-dev-hint')?.classList.add('hidden');
  showAuthError('');
};

window.showResetPassword = function (token) {
  pendingResetToken = token || pendingResetToken;
  hideAllAuthForms();
  document.getElementById('auth-form-reset')?.classList.remove('hidden');
  document.getElementById('auth-sub').textContent = 'Choose a new password';
  showAuthError('');
};

window.submitLogin = async function () {
  showAuthError('');
  try {
    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    const data = await api.login({ email, password });
    setToken(data.token);
    setStoredUser(data.user);
    await window.enterApp(data.user);
  } catch (e) {
    showAuthError(e.message);
  }
};

window.submitRegister = async function () {
  showAuthError('');
  try {
    const username = document.getElementById('reg-username').value.trim();
    const email = document.getElementById('reg-email').value.trim();
    const password = document.getElementById('reg-password').value;
    const data = await api.register({ username, email, password });
    setToken(data.token);
    setStoredUser(data.user);
    await window.enterApp(data.user);
  } catch (e) {
    showAuthError(e.message);
  }
};

window.submitForgotPassword = async function () {
  showAuthError('');
  const hint = document.getElementById('forgot-dev-hint');
  if (hint) {
    hint.classList.add('hidden');
    hint.textContent = '';
  }
  const btn = document.querySelector('#auth-form-forgot .btn-primary');
  try {
    const email = document.getElementById('forgot-email').value.trim();
    if (!email) {
      showAuthError('Enter the email you signed up with.');
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Sending…';
    }
    const data = await api.forgotPassword(email);
    showAuthError(data.message || 'Check your email for a reset link.', 'ok');
    if (data.resetUrl && hint) {
      hint.classList.remove('hidden');
      hint.textContent = 'Dev mode (email not configured): ';
      const a = document.createElement('a');
      a.href = data.resetUrl;
      a.textContent = 'Open reset link';
      hint.appendChild(a);
    } else if (data.devToken && hint) {
      hint.classList.remove('hidden');
      hint.textContent = `Dev token: ${data.devToken}`;
    }
  } catch (e) {
    showAuthError(e.message);
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Send reset link';
    }
  }
};

window.submitResetPassword = async function () {
  showAuthError('');
  const p1 = document.getElementById('reset-password').value;
  const p2 = document.getElementById('reset-password2').value;
  if (p1 !== p2) {
    showAuthError('Passwords do not match');
    return;
  }
  const token =
    pendingResetToken || new URLSearchParams(window.location.search).get('reset');
  if (!token) {
    showAuthError('Missing reset token. Use the link from your email.');
    return;
  }
  try {
    await api.resetPassword(token, p1);
    pendingResetToken = null;
    const url = new URL(window.location.href);
    url.searchParams.delete('reset');
    window.history.replaceState({}, '', url.pathname + url.search);
    showAuthError('');
    alert('Password updated. Sign in with your new password.');
    window.showLogin();
  } catch (e) {
    showAuthError(e.message);
  }
};

window.logoutUser = async function () {
  try {
    if (getToken()) await api.logout();
  } catch {
    /* ignore */
  }
  setToken('');
  setStoredUser(null);
  document.getElementById('app-root')?.classList.add('hidden');
  document.getElementById('auth-screen')?.classList.remove('hidden');
  window.showLogin();
};

let handlingUnauthorized = false;
window.addEventListener('cpvault:unauthorized', async () => {
  if (handlingUnauthorized || !getToken()) return;
  handlingUnauthorized = true;
  setToken('');
  setStoredUser(null);
  document.getElementById('app-root')?.classList.add('hidden');
  document.getElementById('auth-screen')?.classList.remove('hidden');
  window.showLogin();
  showAuthError('Your session has expired. Please sign in again.');
  handlingUnauthorized = false;
});

window.importLegacyLocalStorage = async function () {
  if (!getToken()) {
    showAuthError('Sign in or register first, then import.');
    return;
  }
  try {
    const raw = localStorage.getItem('cpvault_v4');
    if (!raw) {
      showAuthError('No cpvault_v4 data found in this browser.');
      return;
    }
    const vault = JSON.parse(raw);
    const handles = {
      codeforces: localStorage.getItem('cpv_cf') || '',
      leetcode: localStorage.getItem('cpv_lc') || '',
      atcoder: localStorage.getItem('cpv_at') || '',
      cses: localStorage.getItem('cpv_cses') || '',
    };
    await api.importLocal(vault, handles);
    await window.loadStateFromServer();
    showAuthError('');
    alert('Local data imported successfully!');
    document.getElementById('auth-screen')?.classList.add('hidden');
    document.getElementById('app-root')?.classList.remove('hidden');
  } catch (e) {
    showAuthError(e.message);
  }
};

window.enterApp = async function (user) {
  document.getElementById('auth-screen')?.classList.add('hidden');
  document.getElementById('app-root')?.classList.remove('hidden');
  const display = user.displayName || user.username;
  const el = document.getElementById('user-display');
  if (el) el.textContent = display;
  const isAdmin = user.role === 'admin';
  document.getElementById('admin-nav-section')?.classList.toggle('hidden', !isAdmin);
  document.getElementById('admin-nav-item')?.classList.toggle('hidden', !isAdmin);
  if (typeof window.initTagClickDelegation === 'function') {
    window.initTagClickDelegation();
  }
  if (typeof window.loadStateFromServer === 'function') {
    try {
      await window.loadStateFromServer();
      populateTagSuggestions();
      updateBadges();
      startContestScheduler();
      renderDashboard();
      if(typeof window.ensureCfContestsForDashboard==='function')void window.ensureCfContestsForDashboard();
    } catch (e) {
      console.error('Load failed:', e);
      showAuthError('Could not load data: ' + (e.message || 'server error') + '. Run: cd backend && npm run db:init');
      if (typeof window.renderDashboard === 'function') window.renderDashboard();
    }
  }
};

/**
 * Free hosting (Render) puts the API to sleep when idle; the first request can take
 * 30-60s while it boots. Tell the user what's happening and keep retrying.
 */
async function checkBackendStatus() {
  const el = document.getElementById('auth-backend-status');
  const base = import.meta.env.VITE_API_URL || '/api';
  const setStatus = (color, html, border) => {
    if (!el) return;
    el.innerHTML = `<span style="color:var(--${color})">●</span> ${html}`;
    el.style.borderColor = border;
  };
  const started = Date.now();
  const slowTimer = setTimeout(() => {
    setStatus('amber', 'Waking up the server… free hosting sleeps when idle, this can take up to a minute.', 'rgba(245,166,35,0.3)');
  }, 2500);

  try {
    while (Date.now() - started < 90000) {
      try {
        const res = await fetch(`${base}/health`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
        if (res.ok) {
          setStatus('green', 'Server connected — register or sign in below', 'rgba(29,201,160,0.3)');
          return true;
        }
      } catch {
        /* still booting or offline: retry */
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
    setStatus(
      'red',
      import.meta.env.DEV
        ? 'Server not running. Start it with:<br><code style="font-size:10px;display:block;margin-top:6px;color:var(--amber)">npm run dev:api</code><span style="display:block;margin-top:4px">PostgreSQL is needed too — see README.md</span>'
        : 'Server is not responding. Please try again in a minute.',
      'rgba(240,84,112,0.3)'
    );
    return false;
  } finally {
    clearTimeout(slowTimer);
  }
}

async function tryAutoLogin() {
  if (typeof window.initThemeFromStorage === 'function') {
    window.initThemeFromStorage();
  }

  const resetToken = new URLSearchParams(window.location.search).get('reset');
  if (resetToken) {
    await checkBackendStatus();
    window.showResetPassword(resetToken);
    return;
  }

  await checkBackendStatus();
  const token = getToken();
  if (!token) {
    window.showLogin();
    return;
  }
  try {
    const { user } = await api.me();
    setStoredUser(user);
    await window.enterApp(user);
  } catch {
    setToken('');
    setStoredUser(null);
    window.showLogin();
  }
}

// Pressing Enter in an auth form submits it.
const AUTH_SUBMIT = {
  'auth-form-login': () => window.submitLogin(),
  'auth-form-register': () => window.submitRegister(),
  'auth-form-forgot': () => window.submitForgotPassword(),
  'auth-form-reset': () => window.submitResetPassword(),
};
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  const form = e.target.closest(Object.keys(AUTH_SUBMIT).map((id) => `#${id}`).join(','));
  if (!form) return;
  e.preventDefault();
  AUTH_SUBMIT[form.id]();
});

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', tryAutoLogin);
} else {
  tryAutoLogin();
}
