import { api, formatDateTime } from '../api.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';
import { esc, formatErrorAlert, qs, qsa, toast } from '../ui.js';

export async function renderSubmitPaper({ session, container, navigate }, slugOrId) {
  const u = session.user;
  try {
    let ev = null;
    if (/^\d+$/.test(String(slugOrId))) {
      const detail = await api(`/api/events/${slugOrId}`);
      ev = { ...detail.event, themes: detail.themes };
    } else {
      const res = await api(`/api/public/events/${encodeURIComponent(slugOrId)}`);
      ev = res.event;
    }

    if (ev.cfp_state && ev.cfp_state !== 'open') {
      container.innerHTML = `<div class="alert warn">${esc(t('sub_cfp_closed'))}</div>`;
      return;
    }

    container.innerHTML = `<form id="submit-paper-form" class="card stack">
      <div>
        <div class="small muted"><a href="/e/${encodeURIComponent(ev.slug)}">${icon('arrowLeft', 'icon')} ${esc(t('reg_back_ev'))}</a></div>
        <h1 class="mb-0">${esc(t('sub_submit_title'))}</h1>
        <p class="small muted mb-0">${esc(ev.title)} · ${esc(t('ev_cfp_deadline'))} : <span class="mono">${esc(formatDateTime(ev.cfp_deadline))}</span></p>
      </div>

      ${ev.submission_format ? `<div class="alert info small"><strong>${esc(t('ev_sub_format'))} :</strong> ${esc(ev.submission_format)}</div>` : ''}

      <div class="form-grid">
        <div class="field field-full">
          <label for="sp-title">${esc(t('title'))} *</label>
          <input id="sp-title" name="title" type="text" required minlength="5" maxlength="300">
        </div>
        <div class="field">
          <label for="sp-theme">${esc(t('theme'))} *</label>
          <select id="sp-theme" name="theme_id" required>
            ${(ev.themes || []).map((th) => `<option value="${th.id}">${esc(th.title)}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="sp-kw">${esc(t('keywords'))} *</label>
          <input id="sp-kw" name="keywords" type="text" required minlength="3" maxlength="400">
        </div>
        <div class="field">
          <label for="sp-lang">Langue (RG-05) *</label>
          <select id="sp-lang" name="language" required>
            <option value="fr">Français</option>
            <option value="en">Anglais</option>
            <option value="ar">Arabe</option>
          </select>
        </div>
        <div class="field">
          <label for="sp-fmt">Format souhaité (RG-05) *</label>
          <select id="sp-fmt" name="preferred_format" required>
            <option value="oral">Communication orale</option>
            <option value="poster">Poster</option>
          </select>
        </div>
        <div class="field field-full">
          <label for="sp-abs">${esc(t('abstract'))} (100 car. min — 300 mots max) *</label>
          <textarea id="sp-abs" name="abstract" required minlength="100" maxlength="5000"></textarea>
          <span class="hint"><span id="abs-words">0</span> / 300 mots (<span id="abs-count">0</span> car.)</span>
        </div>
      </div>

      <div class="stack-sm">
        <div class="row between">
          <h2 class="mb-0">${esc(t('sub_authors'))}</h2>
          <button type="button" id="add-author-btn" class="btn outline sm">${esc(t('sub_add_author'))}</button>
        </div>
        <div id="authors-list" class="stack-sm">
          <div class="row author-row">
            <input type="text" class="a-name flex-1" placeholder="${esc(t('full_name'))} *" required value="${esc(u.full_name)}">
            <input type="email" class="a-email flex-1" placeholder="${esc(t('email'))} *" required value="${esc(u.email)}">
            <input type="text" class="a-aff flex-1" placeholder="${esc(t('institution'))} *" required value="${esc(u.institution || '')}">
            <label class="row small"><input type="checkbox" class="a-corr w-auto" checked> ${esc(t('sub_corr_short'))}</label>
            <button type="button" class="btn outline sm rem-author">✕</button>
          </div>
        </div>
      </div>

      <div class="field">
        <label for="sp-file">${esc(t('sub_pdf_label'))}</label>
        <input id="sp-file" name="file" type="file" accept="application/pdf,.pdf" required>
        <span class="hint">${esc(t('sub_pdf_hint'))}</span>
      </div>

      <div id="sp-error"></div>

      <div class="row end">
        <button type="submit" class="btn lg" id="sp-submit-btn">${esc(t('sub_submit_btn'))}</button>
      </div>
    </form>`;

    qs('#sp-abs', container).addEventListener('input', (e) => {
      const val = e.target.value.trim();
      qs('#abs-count', container).textContent = String(val.length);
      qs('#abs-words', container).textContent = String(val ? val.split(/\s+/).length : 0);
    });

    qs('#add-author-btn', container).addEventListener('click', () => {
      const row = document.createElement('div');
      row.className = 'row author-row';
      row.innerHTML = `<input type="text" class="a-name flex-1" placeholder="${esc(t('full_name'))} *" required>
        <input type="email" class="a-email flex-1" placeholder="${esc(t('email'))} *" required>
        <input type="text" class="a-aff flex-1" placeholder="${esc(t('institution'))} *" required>
        <label class="row small"><input type="checkbox" class="a-corr w-auto"> ${esc(t('sub_corr_short'))}</label>
        <button type="button" class="btn outline sm rem-author">✕</button>`;
      qs('#authors-list', container).appendChild(row);
    });

    qs('#authors-list', container).addEventListener('click', (e) => {
      if (e.target.closest('.rem-author') && qsa('.author-row', container).length > 1) {
        e.target.closest('.author-row')?.remove();
      }
    });

    qs('#submit-paper-form', container).addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = qs('#sp-submit-btn', container);
      btn.disabled = true;
      qs('#sp-error', container).innerHTML = '';
      try {
        const authors = qsa('.author-row', container).map((r) => ({
          full_name: r.querySelector('.a-name').value.trim(),
          email: r.querySelector('.a-email').value.trim(),
          affiliation: r.querySelector('.a-aff').value.trim(),
          is_corresponding: r.querySelector('.a-corr').checked,
        }));
        const fd = new FormData();
        fd.set('title', qs('#sp-title', container).value.trim());
        fd.set('theme_id', qs('#sp-theme', container).value);
        fd.set('keywords', qs('#sp-kw', container).value.trim());
        fd.set('language', qs('#sp-lang', container).value);
        fd.set('preferred_format', qs('#sp-fmt', container).value);
        fd.set('abstract', qs('#sp-abs', container).value.trim());
        fd.set('authors', JSON.stringify(authors));
        fd.set('file', qs('#sp-file', container).files[0]);

        const out = await api(`/api/events/${ev.id}/submissions`, { method: 'POST', body: fd });
        toast(`${t('op_saved')} (${out.number})`, 'ok');
        navigate(`/submissions/${out.id}`);
      } catch (err) {
        qs('#sp-error', container).innerHTML = formatErrorAlert(err);
        btn.disabled = false;
      }
    });
  } catch (err) {
    container.innerHTML = formatErrorAlert(err);
  }
}
