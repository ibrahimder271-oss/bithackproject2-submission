import { api, fromLocalDateTimeInput, toLocalDateTimeInput } from '../api.js';
import { t, tl } from '../i18n.js';
import { icon } from '../icons.js';
import { debounce, esc, EVENT_COVER_PRESETS, eventCoverUrl, formatErrorAlert, qs, qsa, toast } from '../ui.js';

const EVENT_TYPES = [
  'conf_int', 'conf_nat', 'colloque_int', 'colloque_nat', 'ecole_thematique',
  'journee_etude', 'seminaire', 'workshop', 'journee_doctorale', 'table_ronde',
];
const EVENT_FORMATS = ['presential', 'hybrid', 'online'];

export function buildEventFormHtml(ev = null, { entities = [], rooms = [], themes = [], fees = [], criteria = [], accommodation = [], userEntityId = null } = {}) {
  const feeMap = Object.fromEntries((fees || []).map((f) => [f.category, Number(f.amount)]));
  const feeOnlineMap = Object.fromEntries((fees || []).map((f) => [f.category, f.amount_online != null ? Number(f.amount_online) : '']));
  const initThemes = themes?.length ? themes : [{ title: '', title_en: '' }];
  const initCriteria = criteria?.length ? criteria : [
    { label: 'Originalité / Originality', weight: 30 },
    { label: 'Qualité scientifique / Scientific quality', weight: 40 },
    { label: 'Clarté / Clarity', weight: 20 },
    { label: 'Pertinence / Relevance', weight: 10 },
  ];
  const initAcc = accommodation || [];
  const postVal = ev && ev.status === 'validated';

  return `<form id="ev-form" class="stack">
    <div id="ev-save-bar" class="card card-compact row between">
      <div class="row">
        <span class="chip ${ev ? 'info' : ''}" id="ev-autosave-status">${ev ? `#${ev.id}` : esc(t('evf_new_draft'))}</span>
        <span id="ev-room-warning" class="small"></span>
      </div>
      <div class="row">
        <button type="button" id="ev-save-btn" class="btn outline sm">${esc(t('evf_save_btn'))}</button>
        ${!postVal ? `<button type="button" id="ev-submit-btn" class="btn sm">${icon('check', 'icon')} ${esc(t('evf_submit_btn'))}</button>` : ''}
      </div>
    </div>

    ${ev?.return_reason ? `<div class="alert danger"><strong>${esc(t('evd_return_reason'))}</strong> ${esc(ev.return_reason)}</div>` : ''}
    <div id="ev-form-warnings"></div>
    <div id="ev-form-error"></div>

    <section class="card stack-sm">
      <h2 class="mb-0">${esc(t('evf_sec1'))}</h2>
      <div class="form-grid">
        <div class="field">
          <label for="f-type">${esc(t('evf_type'))}</label>
          <select id="f-type" name="type" ${postVal ? 'disabled' : ''}>
            ${EVENT_TYPES.map((k) => `<option value="${k}" ${ev?.type === k ? 'selected' : ''}>${esc(tl('eventType', k))}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label for="f-format">Format (RG-16)</label>
          <select id="f-format" name="format" ${postVal ? 'disabled' : ''}>
            ${EVENT_FORMATS.map((k) => `<option value="${k}" ${(ev?.format || 'presential') === k ? 'selected' : ''}>${esc(tl('eventFormat', k))}</option>`).join('')}
          </select>
        </div>
        <div class="field field-full">
          <label for="f-entity">${esc(t('evf_entity'))}</label>
          <select id="f-entity" name="entity_id" ${postVal ? 'disabled' : ''}>
            ${entities.map((en) => `<option value="${en.id}" ${(ev?.entity_id || userEntityId) == en.id ? 'selected' : ''}>${esc(en.name)} (${esc(en.type)})</option>`).join('')}
          </select>
        </div>
        <div class="field field-full">
          <label for="f-title">${esc(t('evf_title_fr'))}</label>
          <input id="f-title" name="title" type="text" required minlength="3" maxlength="250" ${postVal ? 'readonly' : ''} value="${esc(ev?.title || '')}">
        </div>
        <div class="field field-full">
          <label for="f-title-en">${esc(t('evf_title_en'))}</label>
          <input id="f-title-en" name="title_en" type="text" maxlength="250" value="${esc(ev?.title_en || '')}">
        </div>
        <div class="field field-full">
          <label for="f-desc">${esc(t('evf_desc'))}</label>
          <textarea id="f-desc" name="description">${esc(ev?.description || '')}</textarea>
        </div>
        <div class="field field-full">
          <label for="f-obj">${esc(t('evf_obj'))}</label>
          <textarea id="f-obj" name="objectives" ${postVal ? 'readonly' : ''}>${esc(ev?.objectives || '')}</textarea>
        </div>
        <div class="field field-full">
          <label>Image de couverture (portail &amp; page événement)</label>
          <input id="f-cover" name="cover_image" type="hidden" value="${esc(ev?.cover_image || '')}">
          <div class="cover-presets" id="cover-presets">
            ${EVENT_COVER_PRESETS.map((p) => `
              <button type="button" class="cover-preset-btn" data-cover="${esc(p.url)}" aria-pressed="${String((ev?.cover_image || '') === p.url)}">
                <img src="${esc(p.url)}" alt="${esc(p.label)}">
                <span>${esc(p.label)}</span>
              </button>`).join('')}
          </div>
          <div class="row mt-1">
            <div class="cover-upload-preview">
              <img id="cover-preview-img" src="${esc(eventCoverUrl(ev || { type: 'conf_nat' }))}" alt="Aperçu couverture">
            </div>
            <div class="stack-sm">
              <label class="btn outline sm w-auto pointer" for="f-cover-file">${icon('upload', 'icon')} Importer une image (PNG/JPG/WEBP)</label>
              <input id="f-cover-file" type="file" accept="image/png,image/jpeg,image/webp" class="sr-only">
              <span class="hint">Choisissez un visuel ci-dessus ou importez votre propre bannière (3 Mo max).</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="card stack-sm">
      <h2 class="mb-0">${esc(t('evf_sec2'))}</h2>
      <div class="form-grid">
        <div class="field">
          <label for="f-start">${esc(t('evf_start'))}</label>
          <input id="f-start" name="start_date" type="date" ${postVal ? 'readonly' : ''} value="${esc((ev?.start_date || '').slice(0, 10))}">
        </div>
        <div class="field">
          <label for="f-end">${esc(t('evf_end'))}</label>
          <input id="f-end" name="end_date" type="date" ${postVal ? 'readonly' : ''} value="${esc((ev?.end_date || '').slice(0, 10))}">
        </div>
        <div class="field">
          <label for="f-loc">${esc(t('evf_loc'))}</label>
          <input id="f-loc" name="location" type="text" ${postVal ? 'readonly' : ''} value="${esc(ev?.location || 'Université Badji Mokhtar - Annaba')}">
        </div>
        <div class="field">
          <label for="f-room">${esc(t('evf_room'))}</label>
          <select id="f-room" name="room_code">
            <option value="">${esc(t('evf_room_none'))}</option>
            ${rooms.map((r) => `<option value="${esc(r.code)}" ${ev?.room_code === r.code ? 'selected' : ''}>${esc(r.name)} (${esc(r.code)} · ${r.capacity})</option>`).join('')}
          </select>
          <span id="room-avail-msg" class="hint"></span>
        </div>
        <div class="field">
          <label for="f-budget">${esc(t('evf_budget'))}</label>
          <input id="f-budget" name="estimated_budget" type="number" min="0" step="100" ${postVal ? 'readonly' : ''} value="${esc(ev?.estimated_budget ?? '')}">
        </div>
        <div class="field">
          <label for="f-cap">Capacité max présentiel (RG-10)</label>
          <input id="f-cap" name="max_capacity" type="number" min="1" max="50000" value="${esc(ev?.max_capacity ?? '')}" placeholder="Ex: 300">
        </div>
        <div class="field">
          <label for="f-revs">${esc(t('evf_revs_per_sub'))}</label>
          <input id="f-revs" name="reviewers_per_submission" type="number" min="1" max="5" ${postVal ? 'readonly' : ''} value="${esc(ev?.reviewers_per_submission ?? 2)}">
        </div>
        <div class="field">
          <label for="f-auth-dl">Date limite inscription auteurs (RG-08)</label>
          <input id="f-auth-dl" name="author_reg_deadline" type="date" ${postVal ? 'readonly' : ''} value="${esc((ev?.author_reg_deadline || '').slice(0, 10))}">
        </div>
      </div>
    </section>

    <section class="card stack-sm">
      <h2 class="mb-0">${esc(t('evf_sec3'))}</h2>
      <div class="form-grid">
        <div class="field">
          <label for="f-cfp-open">${esc(t('ev_cfp_open'))} *</label>
          <input id="f-cfp-open" name="cfp_open_date" type="datetime-local" ${postVal ? 'readonly' : ''} value="${esc(toLocalDateTimeInput(ev?.cfp_open_date))}">
        </div>
        <div class="field">
          <label for="f-cfp-end">${esc(t('ev_cfp_deadline'))} *</label>
          <input id="f-cfp-end" name="cfp_deadline" type="datetime-local" ${postVal ? 'readonly' : ''} value="${esc(toLocalDateTimeInput(ev?.cfp_deadline))}">
        </div>
        <div class="field">
          <label for="f-rev-end">${esc(t('ev_review_deadline'))} *</label>
          <input id="f-rev-end" name="review_deadline" type="datetime-local" ${postVal ? 'readonly' : ''} value="${esc(toLocalDateTimeInput(ev?.review_deadline))}">
        </div>
        <div class="field">
          <label for="f-subfmt">${esc(t('evf_subfmt'))}</label>
          <input id="f-subfmt" name="submission_format" type="text" value="${esc(ev?.submission_format || 'PDF (6–10 pages)')}">
        </div>
      </div>

      <div class="row between mt-1">
        <h3 class="mb-0">${esc(t('evf_themes'))}</h3>
        <button type="button" id="add-theme-btn" class="btn outline sm">${esc(t('evf_add_theme'))}</button>
      </div>
      <div id="themes-list" class="stack-sm">
        ${initThemes.map((th) => `
          <div class="row theme-row" data-id="${th.id || ''}">
            <input type="text" class="theme-title flex-1" placeholder="${esc(t('theme'))}" value="${esc(th.title)}" required>
            <input type="text" class="theme-title-en flex-1" placeholder="${esc(t('evf_title_en'))}" value="${esc(th.title_en || '')}">
            <button type="button" class="btn outline sm remove-row">✕</button>
          </div>`).join('')}
      </div>
    </section>

    <section class="card stack-sm">
      <h2 class="mb-0">${esc(t('evf_sec4'))}</h2>
      <div class="grid-3">
        <div class="field">
          <label for="fee-pres">${esc(t('evf_fee_pres'))}</label>
          <input id="fee-pres" type="number" min="0" ${postVal ? 'readonly' : ''} value="${esc(feeMap.presenter ?? 5000)}">
        </div>
        <div class="field">
          <label for="fee-list">${esc(t('evf_fee_list'))}</label>
          <input id="fee-list" type="number" min="0" ${postVal ? 'readonly' : ''} value="${esc(feeMap.listener ?? 2500)}">
        </div>
        <div class="field">
          <label for="fee-stud">${esc(t('evf_fee_stud'))}</label>
          <input id="fee-stud" type="number" min="0" ${postVal ? 'readonly' : ''} value="${esc(feeMap.student ?? 1000)}">
        </div>
      </div>
      <div class="grid-3">
        <div class="field">
          <label for="fee-pres-on">Tarif en ligne — Présentateur (opt.)</label>
          <input id="fee-pres-on" type="number" min="0" ${postVal ? 'readonly' : ''} value="${esc(feeOnlineMap.presenter ?? '')}">
        </div>
        <div class="field">
          <label for="fee-list-on">Tarif en ligne — Auditeur (opt.)</label>
          <input id="fee-list-on" type="number" min="0" ${postVal ? 'readonly' : ''} value="${esc(feeOnlineMap.listener ?? '')}">
        </div>
        <div class="field">
          <label for="fee-stud-on">Tarif en ligne — Étudiant (opt.)</label>
          <input id="fee-stud-on" type="number" min="0" ${postVal ? 'readonly' : ''} value="${esc(feeOnlineMap.student ?? '')}">
        </div>
      </div>

      <div class="row between mt-1">
        <h3 class="mb-0">${esc(t('evf_criteria'))}</h3>
        <button type="button" id="add-crit-btn" class="btn outline sm">${esc(t('evf_add_crit'))}</button>
      </div>
      <div id="criteria-list" class="stack-sm">
        ${initCriteria.map((c) => `
          <div class="row crit-row">
            <input type="text" class="crit-label flex-2" placeholder="${esc(t('title'))}" value="${esc(c.label)}">
            <input type="number" class="crit-weight w-sm" placeholder="%" min="1" max="100" value="${esc(c.weight)}">
            <button type="button" class="btn outline sm remove-row">✕</button>
          </div>`).join('')}
      </div>

      <div class="row between mt-1">
        <h3 class="mb-0">${esc(t('evf_acc_offers'))}</h3>
        <button type="button" id="add-acc-btn" class="btn outline sm">${esc(t('evf_add_acc'))}</button>
      </div>
      <div id="acc-list" class="stack-sm">
        ${initAcc.map((o) => `
          <div class="row acc-row" data-id="${o.id || ''}">
            <input type="text" class="acc-name flex-2" placeholder="${esc(t('full_name'))}" value="${esc(o.residence_name)}">
            <input type="number" class="acc-places w-sm" placeholder="Places" min="1" value="${esc(o.total_places)}">
            <input type="number" class="acc-price w-sm" placeholder="DZD" min="0" value="${esc(o.price_per_night)}">
            <button type="button" class="btn outline sm remove-row">✕</button>
          </div>`).join('')}
      </div>
    </section>
  </form>`;
}

export function bindEventForm({ container, existingId = null, eventStatus = 'draft', roomReservationRef = null, onSaved = null, onSubmitted = null }) {
  let currentId = existingId;
  const postVal = eventStatus === 'validated';

  const renderWarnings = (warnings) => {
    const box = qs('#ev-form-warnings', container);
    if (!box || !warnings) return;
    const msgs = [];
    for (const c of warnings.calendar || []) msgs.push(`Calendrier universitaire (RG-03) : ${c.title} (${c.start_date} → ${c.end_date})`);
    for (const o of warnings.overlaps || []) msgs.push(`Chevauchement faculté (RG-15) : « ${o.title} » (${o.start_date} → ${o.end_date})`);
    box.innerHTML = msgs.length ? `<div class="alert warn small">${msgs.map((m) => `<div>• ${esc(m)}</div>`).join('')}</div>` : '';
  };

  const collectPayload = () => {
    const themes = qsa('#themes-list .theme-row', container).map((r) => ({
      ...(r.dataset.id ? { id: Number(r.dataset.id) } : {}),
      title: r.querySelector('.theme-title').value.trim(),
      title_en: r.querySelector('.theme-title-en').value.trim() || null,
    })).filter((th) => th.title.length >= 2);

    const criteria = qsa('#criteria-list .crit-row', container).map((r) => ({
      label: r.querySelector('.crit-label').value.trim(),
      weight: Number(r.querySelector('.crit-weight').value || 10),
    })).filter((c) => c.label.length >= 2);

    const accommodation = qsa('#acc-list .acc-row', container).map((r) => ({
      ...(r.dataset.id ? { id: Number(r.dataset.id) } : {}),
      residence_name: r.querySelector('.acc-name').value.trim(),
      total_places: Number(r.querySelector('.acc-places').value || 1),
      price_per_night: Number(r.querySelector('.acc-price').value || 0),
    })).filter((a) => a.residence_name.length >= 2);

    const optNum = (sel) => {
      const v = qs(sel, container)?.value;
      return v !== '' && v != null ? Number(v) : null;
    };

    return {
      type: qs('#f-type', container).value,
      format: qs('#f-format', container).value,
      title: qs('#f-title', container).value.trim(),
      title_en: qs('#f-title-en', container).value.trim() || null,
      cover_image: qs('#f-cover', container)?.value || null,
      description: qs('#f-desc', container).value.trim() || null,
      objectives: qs('#f-obj', container).value.trim() || null,
      entity_id: Number(qs('#f-entity', container).value) || null,
      start_date: qs('#f-start', container).value || null,
      end_date: qs('#f-end', container).value || null,
      location: qs('#f-loc', container).value.trim() || null,
      room_code: qs('#f-room', container).value || null,
      max_capacity: optNum('#f-cap'),
      estimated_budget: optNum('#f-budget'),
      reviewers_per_submission: Number(qs('#f-revs', container).value || 2),
      author_reg_deadline: qs('#f-auth-dl', container).value || null,
      cfp_open_date: fromLocalDateTimeInput(qs('#f-cfp-open', container).value),
      cfp_deadline: fromLocalDateTimeInput(qs('#f-cfp-end', container).value),
      review_deadline: fromLocalDateTimeInput(qs('#f-rev-end', container).value),
      submission_format: qs('#f-subfmt', container).value.trim() || null,
      themes,
      fees: {
        presenter: Number(qs('#fee-pres', container).value || 0),
        listener: Number(qs('#fee-list', container).value || 0),
        student: Number(qs('#fee-stud', container).value || 0),
        presenter_online: optNum('#fee-pres-on'),
        listener_online: optNum('#fee-list-on'),
        student_online: optNum('#fee-stud-on'),
      },
      criteria,
      accommodation,
    };
  };

  const checkRoom = async () => {
    const room = qs('#f-room', container).value;
    const start = qs('#f-start', container).value;
    const end = qs('#f-end', container).value;
    const msgEl = qs('#room-avail-msg', container);
    if (!room || !start || !end || end < start) {
      msgEl.textContent = '';
      return;
    }
    try {
      const q = new URLSearchParams({ room, start, end, ...(roomReservationRef ? { ignore: roomReservationRef } : {}) });
      const res = await api(`/api/rooms?${q.toString()}`);
      msgEl.innerHTML = res.available
        ? `<span class="chip ok">${esc(t('evf_room_ok'))}</span>`
        : `<span class="chip danger">${esc(t('evf_room_busy'))}</span>`;
    } catch {
      msgEl.textContent = '';
    }
  };

  const saveDraft = async (silent = false) => {
    const payload = collectPayload();
    if (!payload.title || payload.title.length < 3) {
      if (!silent) toast(t('evf_title_fr'), 'danger');
      return null;
    }
    const statusEl = qs('#ev-autosave-status', container);
    const errEl = qs('#ev-form-error', container);
    errEl.innerHTML = '';
    statusEl.textContent = t('evf_saving');
    try {
      const res = currentId
        ? await api(`/api/events/${currentId}`, { method: 'PUT', body: payload })
        : await api('/api/events', { method: 'POST', body: payload });
      currentId = res.id;
      statusEl.textContent = `${t('evf_saved')} (#${currentId})`;
      qs('#ev-room-warning', container).textContent = res.room_warning || '';
      renderWarnings(res.warnings);
      if (!silent) toast(t('evf_saved'), 'ok');
      if (onSaved) onSaved(res);
      return res;
    } catch (err) {
      statusEl.textContent = '!';
      if (!silent) errEl.innerHTML = formatErrorAlert(err);
      return null;
    }
  };

  const debouncedSave = debounce(() => {
    if (currentId && !postVal) saveDraft(true);
  }, 1500);

  qs('#ev-form', container).addEventListener('input', debouncedSave);
  ['#f-room', '#f-start', '#f-end'].forEach((s) => qs(s, container).addEventListener('change', checkRoom));
  checkRoom();

  container.addEventListener('click', (e) => {
    if (e.target.closest('.remove-row')) e.target.closest('.row')?.remove();
    const presetBtn = e.target.closest('.cover-preset-btn');
    if (presetBtn) {
      const url = presetBtn.dataset.cover;
      const hidden = qs('#f-cover', container);
      const preview = qs('#cover-preview-img', container);
      if (hidden) hidden.value = url;
      if (preview) preview.src = url;
      qsa('.cover-preset-btn', container).forEach((b) => b.setAttribute('aria-pressed', String(b === presetBtn)));
      if (currentId) debouncedSave();
    }
  });

  const coverFileInput = qs('#f-cover-file', container);
  if (coverFileInput) {
    coverFileInput.addEventListener('change', async () => {
      const file = coverFileInput.files?.[0];
      if (!file) return;
      if (!currentId) {
        const saved = await saveDraft(false);
        if (!saved) { coverFileInput.value = ''; return; }
      }
      try {
        const fd = new FormData();
        fd.set('file', file);
        const res = await api(`/api/events/${currentId}/cover`, { method: 'POST', body: fd });
        const hidden = qs('#f-cover', container);
        const preview = qs('#cover-preview-img', container);
        if (hidden) hidden.value = res.cover_image;
        if (preview) preview.src = res.cover_image;
        qsa('.cover-preset-btn', container).forEach((b) => b.setAttribute('aria-pressed', 'false'));
        toast('Image de couverture enregistrée.', 'ok');
      } catch (err) {
        qs('#ev-form-error', container).innerHTML = formatErrorAlert(err);
      } finally {
        coverFileInput.value = '';
      }
    });
  }

  qs('#add-theme-btn', container).addEventListener('click', () => {
    const row = document.createElement('div');
    row.className = 'row theme-row';
    row.innerHTML = `<input type="text" class="theme-title flex-1" placeholder="${esc(t('theme'))}"><input type="text" class="theme-title-en flex-1" placeholder="${esc(t('evf_title_en'))}"><button type="button" class="btn outline sm remove-row">✕</button>`;
    qs('#themes-list', container).appendChild(row);
  });

  qs('#add-crit-btn', container).addEventListener('click', () => {
    const row = document.createElement('div');
    row.className = 'row crit-row';
    row.innerHTML = `<input type="text" class="crit-label flex-2" placeholder="${esc(t('title'))}"><input type="number" class="crit-weight w-sm" placeholder="%" min="1" max="100" value="10"><button type="button" class="btn outline sm remove-row">✕</button>`;
    qs('#criteria-list', container).appendChild(row);
  });

  qs('#add-acc-btn', container).addEventListener('click', () => {
    const row = document.createElement('div');
    row.className = 'row acc-row';
    row.innerHTML = `<input type="text" class="acc-name flex-2" placeholder="${esc(t('full_name'))}"><input type="number" class="acc-places w-sm" placeholder="Places" min="1" value="10"><input type="number" class="acc-price w-sm" placeholder="DZD" min="0" value="500"><button type="button" class="btn outline sm remove-row">✕</button>`;
    qs('#acc-list', container).appendChild(row);
  });

  qs('#ev-save-btn', container).addEventListener('click', () => saveDraft(false));

  const submitBtn = qs('#ev-submit-btn', container);
  if (submitBtn) {
    submitBtn.addEventListener('click', async () => {
      submitBtn.disabled = true;
      const saved = await saveDraft(false);
      if (!saved) {
        submitBtn.disabled = false;
        return;
      }
      try {
        await api(`/api/events/${currentId}/submit`, { method: 'POST', body: {} });
        toast(t('evf_saved'), 'ok');
        if (onSubmitted) onSubmitted(currentId);
      } catch (err) {
        qs('#ev-form-error', container).innerHTML = formatErrorAlert(err);
        submitBtn.disabled = false;
      }
    });
  }
}

export async function renderEventForm({ session, container, navigate }) {
  if (!session.user.can_create_event) {
    container.innerHTML = `<div class="alert danger">${esc(t('evf_only_creators'))}</div>`;
    return;
  }
  try {
    const [entRes, roomRes] = await Promise.all([api('/api/entities'), api('/api/rooms')]);
    container.innerHTML = `<div class="stack">
      <div class="row between">
        <div>
          <h1 class="mb-0">${esc(t('evf_new_title'))}</h1>
          <p class="small muted mb-0">${esc(t('evf_new_sub'))}</p>
        </div>
        <a href="#/" class="btn outline">${icon('arrowLeft', 'icon')} ${esc(t('back'))}</a>
      </div>
      ${buildEventFormHtml(null, { entities: entRes.entities || [], rooms: roomRes.rooms || [], userEntityId: session.user.entity_id })}
    </div>`;

    bindEventForm({
      container,
      onSaved: (res) => {
        if (res?.id && !window.location.hash.includes(`/events/${res.id}`)) {
          window.history.replaceState(null, '', `#/events/${res.id}`);
        }
      },
      onSubmitted: (id) => {
        navigate(`/events/${id}`);
      },
    });
  } catch (err) {
    container.innerHTML = formatErrorAlert(err);
  }
}
