import { api, formatDateTime, formatMoney } from '../api.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, formatErrorAlert, qs, toast } from '../ui.js';

const CAT_MAP = {
  'Présentateur': 'presenter',
  'Auditeur': 'listener',
  'Étudiant': 'student',
};

export async function renderCheckin({ container }) {
  const history = [];
  let stream = null;
  let scanning = false;

  const stopCamera = () => {
    scanning = false;
    if (stream) {
      stream.getTracks().forEach((tr) => tr.stop());
      stream = null;
    }
  };

  window.addEventListener('hashchange', stopCamera, { once: true });

  container.innerHTML = `<div class="stack">
    <div>
      <h1 class="mb-0">${esc(t('chk_title'))}</h1>
      <p class="small muted mb-0">${esc(t('chk_sub'))}</p>
    </div>

    <div class="layout-split">
      <div class="card stack-sm">
        <div class="row between">
          <h2 class="mb-0">${esc(t('chk_cam_title'))}</h2>
          <button type="button" id="cam-toggle-btn" class="btn outline sm">${esc(t('chk_cam_start'))}</button>
        </div>
        <div class="scanner-box">
          <video id="qr-video" class="scanner-video hidden" playsinline muted></video>
          <div id="qr-placeholder" class="stack-sm center small">
            <div>${icon('qr', 'icon-lg')}</div>
            <div>${esc(t('chk_cam_idle'))}</div>
          </div>
        </div>
        <div id="cam-note" class="small muted"></div>
      </div>

      <div class="stack">
        <form id="checkin-form" class="card stack-sm">
          <h2 class="mb-0">${esc(t('chk_manual_title'))}</h2>
          <div class="field">
            <label for="badge-code">${esc(t('chk_code_label'))}</label>
            <div class="row">
              <input id="badge-code" type="text" class="mono flex-1" maxlength="20" minlength="20" pattern="[A-Za-z0-9]{20}" required placeholder="ABCD2345EFGH6789JKLM">
              <button type="submit" class="btn">${esc(t('chk_validate_btn'))}</button>
            </div>
          </div>
        </form>

        <div id="checkin-result"></div>

        <section class="card stack-sm">
          <h2 class="mb-0">${esc(t('chk_recent_title'))}</h2>
          <div id="checkin-log" class="stack-sm">
            <p class="small muted mb-0">${esc(t('chk_recent_empty'))}</p>
          </div>
        </section>
      </div>
    </div>
  </div>`;

  const extractCode = (raw) => {
    const text = String(raw || '').trim();
    const m = text.match(/([A-Z0-9]{20})$/i) || text.match(/[?&]code=([A-Z0-9]{20})/i);
    return (m ? m[1] : text).toUpperCase();
  };

  const submitCode = async (raw) => {
    const code = extractCode(raw);
    if (!/^[A-Z0-9]{20}$/.test(code)) {
      qs('#checkin-result', container).innerHTML = `<div class="alert danger">${esc(t('verify_invalid_msg'))}</div>`;
      return;
    }
    try {
      const res = await api('/api/checkin', { method: 'POST', body: { code } });
      const tone = !res.valid ? 'danger' : res.alreadyCheckedIn ? 'warn' : 'ok';
      const r = res.registration;
      const catKey = r ? (CAT_MAP[r.category_label] || r.category || r.category_label) : '';
      qs('#checkin-result', container).innerHTML = `<div class="card stack-sm">
        <div class="alert ${tone}"><strong>${esc(res.message)}</strong></div>
        ${r ? `<dl class="kv">
          <dt>${esc(t('full_name'))}</dt><dd><strong>${esc(r.full_name)}</strong></dd>
          <dt>${esc(t('institution'))}</dt><dd>${esc(r.institution)}</dd>
          <dt>${esc(t('category'))}</dt><dd>${esc(tl('category', catKey))}</dd>
          <dt>${esc(t('verify_event'))}</dt><dd>${esc(r.event_title)}</dd>
          <dt>${esc(t('amount'))}</dt><dd class="mono">${esc(formatMoney(r.amount))}</dd>
          ${res.checked_in_at ? `<dt>${esc(t('verify_presence'))}</dt><dd class="mono">${esc(formatDateTime(res.checked_in_at))}</dd>` : ''}
        </dl>` : ''}
      </div>`;

      history.unshift({ code, message: res.message, name: r?.full_name || t('none'), tone });
      qs('#checkin-log', container).innerHTML = history.slice(0, 8).map((h) => `
        <div class="card-soft row between small">
          <span><strong>${esc(h.name)}</strong> <span class="mono muted">(${esc(h.code)})</span></span>
          <span class="chip ${h.tone}">${esc(h.message)}</span>
        </div>`).join('');
    } catch (err) {
      qs('#checkin-result', container).innerHTML = formatErrorAlert(err);
    }
  };

  qs('#checkin-form', container).addEventListener('submit', (e) => {
    e.preventDefault();
    submitCode(qs('#badge-code', container).value);
  });

  qs('#cam-toggle-btn', container).addEventListener('click', async () => {
    const btn = qs('#cam-toggle-btn', container);
    const video = qs('#qr-video', container);
    const placeholder = qs('#qr-placeholder', container);
    const note = qs('#cam-note', container);

    if (scanning) {
      stopCamera();
      video.classList.add('hidden');
      placeholder.classList.remove('hidden');
      btn.textContent = t('chk_cam_start');
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      note.textContent = t('chk_cam_idle');
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = stream;
      await video.play();
      video.classList.remove('hidden');
      placeholder.classList.add('hidden');
      btn.textContent = t('chk_cam_stop');
      scanning = true;

      if ('BarcodeDetector' in window) {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const tick = async () => {
          if (!scanning) return;
          try {
            const codes = await detector.detect(video);
            if (codes.length) {
              const found = extractCode(codes[0].rawValue);
              qs('#badge-code', container).value = found;
              await submitCode(found);
              toast(t('confirmed'), 'ok');
              await new Promise((r) => setTimeout(r, 1800));
            }
          } catch { /* ignore */ }
          if (scanning) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      } else {
        note.textContent = t('chk_cam_idle');
      }
    } catch (err) {
      note.textContent = err.message;
    }
  });
}
