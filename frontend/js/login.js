import { api } from './api.js';
import { onLangChange, t, tl, translateStaticDom } from './i18n.js';
import { icon } from './icons.js';
import { clearSessionCache, initShell } from './shell.js';
import { esc, formatErrorAlert, qs, qsa } from './ui.js';

const DEMO_ACCOUNTS = [
  { email: 'organisateur@univ-annaba.dz', name: 'Dr. Amina Benali', roleCode: 'A2', dept: 'UBMA Annaba' },
  { email: 'directeur.lri@univ-annaba.dz', name: 'Pr. Rachid Mansouri', roleCode: 'N4', dept: 'Laboratoire LRI' },
  { email: 'doyen.ft@univ-annaba.dz', name: 'Pr. Nadia Khelifi', roleCode: 'N2', dept: 'Faculté de Technologie' },
  { email: 'rectorat@univ-annaba.dz', name: 'Pr. Mohamed Saadi', roleCode: 'N3', dept: 'Rectorat UBMA' },
  { email: 'chef.dept.info@univ-annaba.dz', name: 'Dr. Kamel Bouzid', roleCode: 'N1', dept: 'Département Informatique' },
  { email: 'ats@univ-annaba.dz', name: 'Mme Samia Rahmani', roleCode: 'A3', dept: 'Accueil & Badges QR' },
  { email: 'evaluateur@univ-lyon1.fr', name: 'Pr. Claire Martin', roleCode: 'EXT', dept: 'Université Lyon 1' },
  { email: 'auteur@usthb.dz', name: 'Dr. Karim Haddad', roleCode: 'EXT', dept: 'USTHB Alger' },
  { email: 'etudiant@univ-annaba.dz', name: 'Yacine Djebbar', roleCode: 'A1', dept: 'Département Informatique' },
];

function populateRoleSelect() {
  const sel = qs('#login-role-select');
  if (!sel) return;
  const current = sel.value;
  sel.innerHTML = [
    `<option value="">${esc(t('login_role_placeholder'))}</option>`,
    ...DEMO_ACCOUNTS.map((a) => `<option value="${esc(a.email)}">${esc(tl('role', a.roleCode))} — ${esc(a.name)} (${esc(a.email)})</option>`),
  ].join('');
  if (current) sel.value = current;
}

function nextTarget() {
  const next = new URLSearchParams(window.location.search).get('next');
  if (next && next.startsWith('/') && !next.startsWith('//')) return next;
  return '/app';
}

async function doLogin(email, password) {
  const errBox = qs('#login-error');
  const btn = qs('#login-submit');
  errBox.innerHTML = '';
  btn.disabled = true;
  try {
    await api('/api/auth/login', { method: 'POST', body: { email, password } });
    clearSessionCache();
    window.location.href = nextTarget();
  } catch (err) {
    errBox.innerHTML = formatErrorAlert(err);
    btn.disabled = false;
  }
}

function renderDemoAccounts() {
  const list = qs('#demo-list');
  if (!list) return;
  list.innerHTML = DEMO_ACCOUNTS.map((a) => `
    <button type="button" class="demo-btn" data-email="${esc(a.email)}">
      <div>
        <strong>${esc(a.name)}</strong>
        <div class="small muted">${esc(a.dept)}</div>
        <div class="mono small muted">${esc(a.email)}</div>
      </div>
      <span class="chip brand">${esc(tl('role', a.roleCode))}</span>
    </button>`).join('');

  qsa('.demo-btn', list).forEach((btn) => {
    btn.addEventListener('click', () => {
      const email = btn.dataset.email;
      qs('#login-email').value = email;
      qs('#login-password').value = 'Demo@2026!';
      doLogin(email, 'Demo@2026!');
    });
  });
}

async function boot() {
  const session = await initShell({ activeNav: 'workspace' });
  translateStaticDom();

  if (session?.user) {
    window.location.href = nextTarget();
    return;
  }

  onLangChange(() => {
    translateStaticDom();
    if (session?.demo_mode) {
      populateRoleSelect();
      renderDemoAccounts();
    }
  });

  qs('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await doLogin(qs('#login-email').value.trim(), qs('#login-password').value);
  });

  const roleSelect = qs('#login-role-select');
  if (roleSelect) {
    roleSelect.addEventListener('change', () => {
      const email = roleSelect.value;
      if (!email) return;
      qs('#login-email').value = email;
      qs('#login-password').value = 'Demo@2026!';
      qs('#login-error').innerHTML = '';
      qs('#login-submit')?.focus();
    });
  }

  const togglePassBtn = qs('#toggle-pass-btn');
  const passInput = qs('#login-password');
  if (togglePassBtn && passInput) {
    togglePassBtn.innerHTML = icon('eye', 'icon');
    togglePassBtn.addEventListener('click', () => {
      const show = passInput.type === 'password';
      passInput.type = show ? 'text' : 'password';
      togglePassBtn.setAttribute('aria-pressed', String(show));
      togglePassBtn.innerHTML = icon(show ? 'eyeOff' : 'eye', 'icon');
    });
  }

  if (session?.demo_mode) {
    qs('#login-layout').className = 'layout-split auth-split';
    qs('#login-role-box')?.classList.remove('hidden');
    populateRoleSelect();
    qs('#demo-panel').classList.remove('hidden');
    renderDemoAccounts();
  }
}

boot();
