import { api, formatMoney } from './api.js';
import { onLangChange, t, translateStaticDom } from './i18n.js';
import { icon } from './icons.js';
import { initShell } from './shell.js';
import { esc, formatErrorAlert, qs, qsa, toast } from './ui.js';

let activeRef = '';

function getRef() {
  const m = window.location.hash.match(/ref=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : new URLSearchParams(window.location.search).get('ref') || '';
}

function getReturnUrl(slug) {
  const ref = getRef();
  const savedRaw = sessionStorage.getItem(`ubma_reg_return_${ref}`) || sessionStorage.getItem('ubma_last_reg');
  if (savedRaw) {
    try {
      const saved = JSON.parse(savedRaw);
      if (saved.token) {
        return `/register.html?event=${encodeURIComponent(saved.event || slug || '')}#token=${encodeURIComponent(saved.token)}`;
      }
    } catch { /* ignore */ }
  }
  return slug ? `/e/${encodeURIComponent(slug)}` : '/';
}

async function renderTx(ref) {
  const root = qs('#pay-root');
  activeRef = ref;
  try {
    const tx = await api(`/api/mock/gateway/${encodeURIComponent(ref)}`);
    const returnUrl = getReturnUrl(tx.return_slug);
    const done = tx.status !== 'initiated';
    const statusLabel = tx.status === 'succeeded' ? t('pay_ok') : tx.status === 'failed' ? t('pay_fail') : t('pay_wait');

    root.innerHTML = `
      <div class="card stack">
        <div class="row between">
          <div>
            <span class="chip info">${esc(tx.gateway)}</span>
            <h2 class="mt-1 mb-0">${esc(tx.merchant)}</h2>
            <p class="small muted mb-0">${esc(tx.label)}</p>
          </div>
          <div class="text-right">
            <div class="small muted">${esc(t('pay_amount_due'))}</div>
            <div class="metric-val mono">${esc(formatMoney(tx.amount))}</div>
          </div>
        </div>

        <dl class="kv card-soft">
          <dt>${esc(t('pay_tx_label'))}</dt><dd class="mono">${esc(tx.transaction_ref)}</dd>
          <dt>${esc(t('status'))}</dt><dd><span class="chip ${tx.status === 'succeeded' ? 'ok' : tx.status === 'failed' ? 'danger' : 'warn'}">${esc(statusLabel)}</span></dd>
        </dl>

        <div id="gw-feedback"></div>

        ${!done ? `
          <div class="stack-sm">
            <div class="grid-3">
              <button type="button" class="btn secondary lg gw-outcome" data-outcome="success">${icon('check', 'icon')} ${esc(t('pay_confirm_btn'))}</button>
              <button type="button" class="btn danger lg gw-outcome" data-outcome="failure">${icon('alert', 'icon')} ${esc(t('pay_cancel_btn'))}</button>
              <button type="button" class="btn outline lg gw-outcome" data-outcome="timeout">${icon('clock', 'icon')} ${esc(t('pay_timeout_btn'))}</button>
            </div>
          </div>
          <div>
            <a href="${esc(returnUrl)}" class="small muted">${icon('arrowLeft', 'icon')} ${esc(t('pay_back_dossier'))}</a>
          </div>` : `
          <div class="row end">
            <a href="${esc(returnUrl)}" class="btn lg">${esc(t('pay_back_dossier'))} ${icon('arrowRight', 'icon')}</a>
          </div>`}
      </div>`;

    qsa('.gw-outcome').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const outcome = btn.dataset.outcome;
        qsa('.gw-outcome').forEach((b) => { b.disabled = true; });
        try {
          const res = await api(`/api/mock/gateway/${encodeURIComponent(ref)}`, {
            method: 'POST',
            body: { outcome },
          });
          if (outcome === 'timeout') {
            qs('#gw-feedback').innerHTML = `<div class="alert warn">${esc(t('pay_timeout_msg'))}</div>`;
            qsa('.gw-outcome').forEach((b) => { b.disabled = false; });
          } else {
            toast(res.paid ? t('pay_ok') : t('pay_fail'), res.paid ? 'ok' : 'danger');
            await renderTx(ref);
          }
        } catch (err) {
          qs('#gw-feedback').innerHTML = formatErrorAlert(err);
          qsa('.gw-outcome').forEach((b) => { b.disabled = false; });
        }
      });
    });
  } catch (err) {
    root.innerHTML = formatErrorAlert(err);
  }
}

async function boot() {
  await initShell({ activeNav: 'events' });
  translateStaticDom();
  onLangChange(() => {
    translateStaticDom();
    if (activeRef) renderTx(activeRef);
  });

  const ref = getRef();
  if (!ref) {
    qs('#pay-root').innerHTML = `<div class="alert warn">${esc(t('pay_tx_label'))} : ${esc(t('none'))}</div>`;
    return;
  }
  await renderTx(ref);
}

boot();
