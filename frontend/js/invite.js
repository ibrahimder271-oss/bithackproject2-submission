import { api } from './api.js';
import { onLangChange, t, translateStaticDom } from './i18n.js';
import { clearSessionCache, initShell } from './shell.js';
import { esc, formatErrorAlert, qs, toast } from './ui.js';

let loadedInfo = null;
let loadedToken = '';

function getToken() {
  const m = window.location.hash.match(/token=([^&]+)/);
  if (m) return decodeURIComponent(m[1]);
  return new URLSearchParams(window.location.search).get('token') || '';
}

function renderInviteForm() {
  const root = qs('#invite-root');
  if (!loadedToken) {
    root.innerHTML = `<div class="alert warn">${esc(t('invite_missing'))}</div>`;
    return;
  }
  if (!loadedInfo) return;

  const existingName = qs('#inv-name')?.value;
  root.innerHTML = `<form id="invite-form" class="card stack">
    <div class="alert info">
      <strong>${esc(t('invite_confirmed'))}</strong> — <strong>${esc(loadedInfo.email)}</strong> (${esc(loadedInfo.institution || t('none'))}).
    </div>
    <div class="field">
      <label for="inv-name">${esc(t('invite_name_label'))}</label>
      <input id="inv-name" name="full_name" type="text" required minlength="3" maxlength="150" value="${esc(existingName ?? loadedInfo.full_name ?? '')}">
    </div>
    <div class="field">
      <label for="inv-pass">${esc(t('invite_pass_label'))}</label>
      <input id="inv-pass" name="password" type="password" required minlength="10" maxlength="128" autocomplete="new-password">
      <span class="hint">${esc(t('signup_pass_hint'))}</span>
    </div>
    <div id="inv-error"></div>
    <div class="row end">
      <button type="submit" class="btn lg" id="inv-submit">${esc(t('invite_btn'))}</button>
    </div>
  </form>`;

  qs('#invite-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = qs('#inv-submit');
    btn.disabled = true;
    qs('#inv-error').innerHTML = '';
    try {
      await api('/api/auth/invite', {
        method: 'POST',
        body: {
          token: loadedToken,
          full_name: qs('#inv-name').value.trim(),
          password: qs('#inv-pass').value,
        },
      });
      clearSessionCache();
      toast(t('invite_ok'), 'ok');
      window.location.href = '/app.html#/reviews';
    } catch (err) {
      qs('#inv-error').innerHTML = formatErrorAlert(err);
      btn.disabled = false;
    }
  });
}

async function boot() {
  await initShell({ activeNav: 'workspace' });
  translateStaticDom();
  onLangChange(() => {
    translateStaticDom();
    renderInviteForm();
  });

  loadedToken = getToken();
  if (!loadedToken) {
    renderInviteForm();
    return;
  }

  try {
    loadedInfo = await api(`/api/auth/invite?token=${encodeURIComponent(loadedToken)}`);
    renderInviteForm();
  } catch (err) {
    qs('#invite-root').innerHTML = formatErrorAlert(err);
  }
}

boot();
