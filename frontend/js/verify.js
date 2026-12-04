import { api, formatDateRange, formatDateTime, formatMoney } from './api.js';
import { onLangChange, t, tl, translateStaticDom } from './i18n.js';
import { icon } from './icons.js';
import { initShell } from './shell.js';
import { esc, formatErrorAlert, qs } from './ui.js';

const CAT_MAP = {
  'Présentateur': 'presenter',
  'Auditeur': 'listener',
  'Étudiant': 'student',
};

let lastCode = '';
let lastResult = null;

function renderResult(clean, res) {
  const out = qs('#verify-result');
  if (!res.valid) {
    out.innerHTML = `<div class="card stack-sm">
      <div class="alert danger row-nowrap">${icon('alert', 'icon-lg')} <div><strong>${esc(t('verify_invalid_title'))}</strong><div class="small">${esc(res.message || t('verify_invalid_msg'))}</div></div></div>
    </div>`;
    return;
  }

  const reg = res.registration;
  const catKey = reg ? (CAT_MAP[reg.category] || reg.category) : '';
  const isPaid = reg && (reg.payment === 'Payée' || reg.payment === 'paid' || reg.payment === 'Paid');

  const regHtml = reg
    ? `<hr>
       <h3 class="mb-0">${esc(t('verify_part_details'))}</h3>
       <dl class="kv">
         <dt>${esc(t('category'))}</dt><dd>${esc(tl('category', catKey))}</dd>
         <dt>${esc(t('verify_payment'))}</dt><dd><span class="chip ${isPaid ? 'ok' : 'warn'}">${esc(isPaid ? t('paid_fem') : t('pending_short'))}</span></dd>
         ${reg.paid_at ? `<dt>${esc(t('verify_paid_at'))}</dt><dd class="mono">${esc(formatDateTime(reg.paid_at))}</dd>` : ''}
         <dt>${esc(t('verify_presence'))}</dt><dd>${reg.present ? `<span class="chip ok">${esc(t('confirmed'))}</span>` : `<span class="chip">${esc(t('not_checked_in'))}</span>`}</dd>
         ${reg.amount != null ? `<dt>${esc(t('amount'))}</dt><dd class="mono">${esc(formatMoney(reg.amount))}</dd>` : ''}
         ${reg.transaction_ref ? `<dt>${esc(t('verify_tx_ref'))}</dt><dd class="mono">${esc(reg.transaction_ref)}</dd>` : ''}
       </dl>`
    : '';

  out.innerHTML = `<article class="card stack-sm">
    <div class="alert ok row-nowrap">${icon('shield', 'icon-lg')} <div><strong>${esc(t('verify_valid_title'))}</strong><div class="small">${esc(t('verify_verified_code'))} <span class="mono">${esc(clean)}</span></div></div></div>
    <dl class="kv">
      <dt>${esc(t('verify_doc_type'))}</dt><dd><span class="chip brand">${esc(res.type_label || res.type)}</span></dd>
      <dt>${esc(t('verify_holder'))}</dt><dd><strong>${esc(res.holder_name || t('none'))}</strong></dd>
      <dt>${esc(t('verify_event'))}</dt><dd>${esc(res.event?.title || t('none'))}</dd>
      <dt>${esc(t('dates'))}</dt><dd>${esc(formatDateRange(res.event?.start_date, res.event?.end_date))}</dd>
      <dt>${esc(t('location'))}</dt><dd>${esc(res.event?.location || t('none'))}</dd>
      <dt>${esc(t('verify_issued'))}</dt><dd class="mono">${esc(formatDateTime(res.issued_at))}</dd>
    </dl>
    ${regHtml}
  </article>`;
}

async function checkCode(code) {
  const out = qs('#verify-result');
  const clean = String(code || '').trim().toUpperCase();
  if (!clean) return;
  lastCode = clean;
  out.innerHTML = `<div class="card muted">${esc(t('verify_checking'))}</div>`;
  try {
    const res = await api(`/api/public/verify/${encodeURIComponent(clean)}`);
    lastResult = res;
    renderResult(clean, res);
  } catch (err) {
    lastResult = null;
    out.innerHTML = formatErrorAlert(err);
  }
}

async function boot() {
  await initShell({ activeNav: 'verify' });
  translateStaticDom();
  onLangChange(() => {
    translateStaticDom();
    if (lastCode && lastResult) renderResult(lastCode, lastResult);
  });

  const input = qs('#verify-code');
  const form = qs('#verify-form');
  const codeParam = new URLSearchParams(window.location.search).get('code');

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value.trim().toUpperCase();
    input.value = val;
    window.history.replaceState(null, '', `/verifier?code=${encodeURIComponent(val)}`);
    checkCode(val);
  });

  if (codeParam) {
    input.value = codeParam.trim().toUpperCase();
    await checkCode(input.value);
  }
}

boot();
