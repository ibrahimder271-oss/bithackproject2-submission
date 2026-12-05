import { api, formatDateRange, formatDateTime, formatMoney } from './api.js';
import { getLang, onLangChange, t, tl, translateStaticDom } from './i18n.js';
import { initShell, setSubbar } from './shell.js';
import { cfpBadge, displayEventType, esc, qs, toast } from './ui.js';

let loadedEvent = null;

function renderPublicEvent(ev) {
  const lang = getLang();
  const cfp = cfpBadge(ev);
  const slugEnc = encodeURIComponent(ev.slug);
  const regOpen = !!ev.registration_open;
  const cfpOpen = ev.cfp_state === 'open';
  const dateRange = formatDateRange(ev.start_date, ev.end_date);
  const displayTitle = lang === 'en' && ev.title_en ? ev.title_en : ev.title;
  const displayDesc = lang === 'en' && ev.description_en ? ev.description_en : ev.description;
  const rawAlt = lang === 'en' && ev.title_en ? ev.title : ev.title_en;
  const altTitle = rawAlt && rawAlt !== displayTitle ? rawAlt : '';

  const themesHtml = ev.themes?.length
    ? `<ol>${ev.themes.map((th) => `<li>${esc(lang === 'en' && th.title_en ? th.title_en : th.title)}</li>`).join('')}</ol>`
    : `<p class="muted">${esc(t('none'))}</p>`;

  const speakersHtml = ev.speakers?.length
    ? `<ul class="list-plain">${ev.speakers.map((sp) => `
        <li><strong>${esc(sp.full_name)}</strong> <span class="muted">(${esc(sp.affiliation)})</span> — « ${esc(sp.talk_title)} » <span class="chip">${esc(sp.delivery_mode === 'remote' ? 'À distance' : 'Sur place')}</span></li>`).join('')}</ul>`
    : '';

  const programHtml = ev.program?.length
    ? ev.program.map((s) => `
      <div class="program-session">
        <h3 class="mb-0">${esc(s.title)}</h3>
        <p class="muted small">${esc(s.day)} · ${esc(s.start_time)}–${esc(s.end_time)}${s.room ? ` · ${esc(s.room)}` : ''}${s.chair_name ? ` · ${esc(t('ev_chair_badge'))} : ${esc(s.chair_name)}` : ''}${s.visio_url ? ` · <a href="${esc(s.visio_url)}" target="_blank" rel="noopener">Visioconférence</a>` : ''}</p>
        ${s.items.map((it) => `
          <div class="program-item">
            <span class="mono">${esc(it.start_time)}–${esc(it.end_time)}</span>
            <span><strong>${esc(it.title)}</strong>${it.is_speaker ? ' <span class="chip brand">Invité</span>' : ''}<br><span class="muted small">${esc(it.presenter_name)} (${esc(it.delivery_mode === 'remote' ? 'À distance' : 'Sur place')})</span></span>
          </div>`).join('')}
      </div>`).join('')
    : `<p class="muted">${esc(t('ev_program_empty'))}</p>`;

  const committeeHtml = ev.committee?.length
    ? `<ul class="list-plain">${ev.committee.map((m) => {
        const nameHtml = m.committee === 'scientific' && m.user_id
          ? `<a href="/cv.html?id=${encodeURIComponent(m.user_id)}" class="committee-link"><strong>${esc(m.full_name)}</strong></a>`
          : `<strong>${esc(m.full_name)}</strong>`;
        return `<li>${nameHtml} — <span class="muted">${esc(m.affiliation)}</span> <span class="chip ${['chair', 'org_chair'].includes(m.role) ? 'brand' : ''}">${esc(tl('committeeRole', m.role))}</span></li>`;
      }).join('')}</ul>`
    : `<p class="muted">${esc(t('none'))}</p>`;

  const feesHtml = ['presenter', 'listener', 'student'].map((cat) => {
    const fee = ev.fees?.find((f) => f.category === cat);
    if (!fee) return '';
    const on = fee.amount_online != null ? ` · en ligne: ${formatMoney(fee.amount_online)}` : '';
    return `<li class="row between"><span>${esc(tl('category', cat))}</span><strong>${esc(formatMoney(fee.amount))}${esc(on)}</strong></li>`;
  }).join('');

  const accHtml = ev.accommodation?.length
    ? `<section class="card">
         <h2>${esc(t('ev_accommodation'))}</h2>
         <ul class="list-plain">${ev.accommodation.map((o) => `
           <li><strong>${esc(o.residence_name)}</strong><br>
           <span class="muted small">${esc(formatMoney(o.price_per_night))} ${esc(t('per_night'))} · </span>
           ${o.remaining > 0 ? `<span class="chip ok">${esc(t('places_left', { n: o.remaining }))}</span>` : `<span class="chip danger">${esc(t('full_quota'))}</span>`}</li>`).join('')}</ul>
       </section>`
    : '';

  const pubs = [];
  if (ev.proceedings_url) pubs.push(`<li><a href="${esc(ev.proceedings_url)}" target="_blank" rel="noopener">${esc(t('open_pdf'))}</a></li>`);
  if (ev.bib_url) pubs.push(`<li><a href="${esc(ev.bib_url)}" target="_blank" rel="noopener">BIB — ${esc(ev.bib_reference || ev.bib_ref || 'Archive')}</a></li>`);
  else if (ev.bib_reference) pubs.push(`<li class="row between"><span class="small muted">BIB</span><span class="mono">${esc(ev.bib_reference)}</span></li>`);
  if (ev.asjp_url) pubs.push(`<li><a href="${esc(ev.asjp_url)}" target="_blank" rel="noopener">ASJP — ${esc(ev.asjp_doi || 'DOI')}</a></li>`);
  else if (ev.asjp_doi) pubs.push(`<li class="row between"><span class="small muted">DOI (ASJP)</span><span class="mono">${esc(ev.asjp_doi)}</span></li>`);
  const pubHtml = pubs.length
    ? `<section class="card"><h2>${esc(t('ev_publications'))}</h2><ul class="list-plain">${pubs.join('')}</ul></section>`
    : '';

  const partnersHtml = ev.partners?.length
    ? `<section class="card"><h2>Co-organisateurs &amp; Sponsors</h2><ul class="list-plain">${ev.partners.map((p) => `
        <li class="row between">
          <span><strong>${esc(p.name)}</strong>${p.website ? ` · <a href="${esc(p.website)}" target="_blank" rel="noopener">Site</a>` : ''}</span>
          <span class="chip ${p.kind === 'co_organizer' ? 'brand' : 'info'}">${esc(p.kind === 'co_organizer' ? 'Co-organisateur' : 'Sponsor')}</span>
        </li>`).join('')}</ul></section>`
    : '';

  const awardsHtml = ev.awards?.length
    ? `<section class="card"><h2>Prix &amp; Distinctions scientifiques</h2><ul class="list-plain">${ev.awards.map((a) => `
        <li><span class="chip ok">${esc(a.award === 'best_paper' ? 'Meilleure communication' : 'Meilleur poster')}</span> <strong>${esc(a.title)}</strong> — <span class="muted">${esc(a.author_name || '')}</span></li>`).join('')}</ul></section>`
    : '';

  const compHtml = ev.is_competition
    ? `<section class="card stack-sm">
        <h2>Compétition étudiante &amp; Collaboration inter-universitaire</h2>
        ${ev.partner_universities ? `<p class="mb-0"><strong>Universités &amp; partenaires :</strong> ${esc(ev.partner_universities)}</p>` : ''}
        ${ev.competition_prizes ? `<p class="mb-0"><strong>Prix &amp; distinctions :</strong> ${esc(ev.competition_prizes)}</p>` : ''}
        ${ev.competition_rules ? `<p class="small muted mb-0"><strong>Règlement :</strong> ${esc(ev.competition_rules)}</p>` : ''}
      </section>`
    : '';

  const surveyHtml = ev.status === 'closed'
    ? `<section class="card stack-sm" id="survey-section">
        <div class="row between">
          <h2 class="mb-0">Questionnaire de satisfaction</h2>
          ${ev.survey?.count ? `<span class="chip ok mono">${esc(ev.survey.avg_overall)} / 5 (${ev.survey.count} avis)</span>` : ''}
        </div>
        <form id="public-survey-form" class="form-grid">
          <div class="field"><label for="sv-ov">Satisfaction globale (1–5)</label><select id="sv-ov" name="overall_rating"><option value="5">5 — Excellent</option><option value="4">4 — Très bien</option><option value="3">3 — Bien</option><option value="2">2 — Moyen</option><option value="1">1 — À améliorer</option></select></div>
          <div class="field"><label for="sv-org">Organisation (1–5)</label><select id="sv-org" name="org_rating"><option value="5">5</option><option value="4">4</option><option value="3">3</option><option value="2">2</option><option value="1">1</option></select></div>
          <div class="field"><label for="sv-sci">Contenu scientifique (1–5)</label><select id="sv-sci" name="scientific_rating"><option value="5">5</option><option value="4">4</option><option value="3">3</option><option value="2">2</option><option value="1">1</option></select></div>
          <div class="field field-full"><label for="sv-com">Commentaire (optionnel)</label><input id="sv-com" name="comment" type="text" maxlength="500" placeholder="Votre retour sur la manifestation..."></div>
          <div id="sv-msg" class="field-full"></div>
          <div class="field-full row end"><button type="submit" class="btn outline sm">Envoyer mon avis</button></div>
        </form>
      </section>`
    : '';

  const statusBanner = ev.status === 'cancelled'
    ? `<div class="alert danger"><strong>Manifestation annulée</strong>${ev.cancel_reason ? ` — ${esc(ev.cancel_reason)}` : ''}</div>`
    : ev.status === 'postponed'
      ? `<div class="alert warn"><strong>Manifestation reportée</strong>${ev.cancel_reason ? ` — ${esc(ev.cancel_reason)}` : ''}</div>`
      : '';

  return `<section class="hero">
    ${ev.cover_image ? `<img class="hero-bg-img" src="${esc(ev.cover_image)}" alt=""><div class="hero-bg-scrim" aria-hidden="true"></div>` : ''}
    <div class="inner">
      <div class="row mb-1">
        <span class="chip brand">${esc(displayEventType(ev))}</span>
        <span class="chip info">${esc(tl('eventFormat', ev.format || 'presential'))}</span>
        ${ev.is_competition ? '<span class="chip ok">Compétition étudiante</span>' : ''}
        <span class="chip ${esc(cfp.tone)}">${esc(cfp.label)}</span>
      </div>
      <h1>${esc(displayTitle)}</h1>
      ${altTitle ? `<p class="muted mb-1">${esc(altTitle)}</p>` : ''}
      <div class="meta">
        <span>${esc(dateRange)}</span>
        <span>${esc(ev.location || t('none'))}${ev.room ? ` · ${esc(ev.room.name)}` : ''}</span>
        <span>${esc(ev.entity_name)}</span>
      </div>
      <div class="actions">
        ${regOpen ? `<a class="btn light" href="/register.html?event=${slugEnc}">${esc(t('ev_register_btn'))}</a>` : ''}
        ${cfpOpen ? `<a class="btn outline-light" href="/app.html#/submit/${slugEnc}">${esc(t('ev_submit_btn'))}</a>` : ''}
      </div>
    </div>
  </section>
  <div class="container">
    ${statusBanner ? `<div class="mb-2">${statusBanner}</div>` : ''}
    <div class="layout-side">
      <div class="stack">
        <section class="card">
          <h2>${esc(t('ev_presentation'))}</h2>
          <p>${esc(displayDesc || t('none'))}</p>
          ${ev.objectives ? `<div><h3>${esc(t('ev_objectives'))}</h3><p>${esc(ev.objectives)}</p></div>` : ''}
        </section>
        ${compHtml}
        ${awardsHtml}
        ${speakersHtml ? `<section class="card"><h2>Conférenciers invités</h2>${speakersHtml}</section>` : ''}
        <section class="card"><h2>${esc(t('ev_themes'))}</h2>${themesHtml}</section>
        <section class="card"><h2>${esc(t('ev_program'))}</h2>${programHtml}</section>
        <section class="card"><h2>${esc(t('ev_committee'))}</h2>${committeeHtml}</section>
        ${surveyHtml}
      </div>
      <aside class="stack">
        <section class="card">
          <h2>${esc(t('ev_key_dates'))}</h2>
          <dl class="kv">
            <dt>${esc(t('ev_cfp_open'))}</dt><dd>${esc(formatDateTime(ev.cfp_open_date))}</dd>
            <dt>${esc(t('ev_cfp_deadline'))}</dt><dd>${esc(formatDateTime(ev.cfp_deadline))}</dd>
            <dt>${esc(t('ev_review_deadline'))}</dt><dd>${esc(formatDateTime(ev.review_deadline))}</dd>
            <dt>${esc(t('dates'))}</dt><dd>${esc(dateRange)}</dd>
            ${ev.max_capacity ? `<dt>Capacité présentiel</dt><dd>${esc(ev.presential_taken ?? 0)} / ${esc(ev.max_capacity)}</dd>` : ''}
          </dl>
          ${ev.submission_format ? `<p class="small mt-1 mb-0"><strong>${esc(t('ev_sub_format'))} : </strong>${esc(ev.submission_format)}</p>` : ''}
        </section>
        <section class="card">
          <h2>${esc(t('ev_fees'))}</h2>
          <ul class="list-plain">${feesHtml}</ul>
        </section>
        ${partnersHtml}
        ${accHtml}
        ${pubHtml}
        ${regOpen ? `<a class="btn lg block" href="/register.html?event=${slugEnc}">${esc(t('ev_register_btn'))}</a>` : ''}
        ${ev.organizer_name ? `<p class="small muted">${esc(t('ev_organizer'))} : ${esc(ev.organizer_name)}</p>` : ''}
      </aside>
    </div>
  </div>`;
}

async function ensureEventAndRender(page, slug) {
  if (!loadedEvent) {
    const res = await api(`/api/public/events/${encodeURIComponent(slug)}`);
    loadedEvent = res.event;
  }
  const lang = getLang();
  const titleText = (lang === 'en' && loadedEvent.title_en) ? loadedEvent.title_en : loadedEvent.title;
  document.title = `${titleText} — UBMA`;
  setSubbar(`${displayEventType(loadedEvent)} · ${titleText}`, `${formatDateRange(loadedEvent.start_date, loadedEvent.end_date)} · ${tl('eventFormat', loadedEvent.format || 'presential')}`);
  page.innerHTML = renderPublicEvent(loadedEvent);

  const svForm = qs('#public-survey-form', page);
  if (svForm) {
    svForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(svForm);
      const msgEl = qs('#sv-msg', page);
      try {
        await api(`/api/public/events/${encodeURIComponent(slug)}/survey`, {
          method: 'POST',
          body: {
            overall_rating: Number(fd.get('overall_rating')),
            org_rating: Number(fd.get('org_rating')),
            scientific_rating: Number(fd.get('scientific_rating')),
            comment: fd.get('comment') || null,
          },
        });
        msgEl.innerHTML = `<div class="alert ok">Merci pour votre évaluation !</div>`;
        toast('Avis enregistré', 'ok');
        svForm.querySelector('button[type="submit"]').disabled = true;
      } catch (err) {
        msgEl.innerHTML = `<div class="alert danger">${esc(err.message)}</div>`;
      }
    });
  }
}

async function boot() {
  await initShell({ activeNav: 'events' });
  translateStaticDom();
  const page = qs('#page');
  if (!page) return;
  const ssrSlug = page.dataset.ssrSlug;
  const slug = ssrSlug || new URLSearchParams(window.location.search).get('slug');

  if (!slug) {
    page.innerHTML = `<div class="container"><div class="alert warn">${esc(t('ev_not_found'))}</div></div>`;
    return;
  }

  onLangChange(async () => {
    try {
      await ensureEventAndRender(page, slug);
    } catch (err) {
      page.innerHTML = `<div class="container"><div class="alert warn">${esc(err.message)}</div></div>`;
    }
  });

  if (ssrSlug && getLang() === 'fr') {
    const ssrTitle = page.querySelector('h1')?.textContent?.trim();
    const ssrChip = page.querySelector('.chip.brand')?.textContent?.trim();
    const ssrDate = page.querySelector('.meta span')?.textContent?.trim() || '';
    if (ssrTitle) setSubbar(`${ssrChip ? `${ssrChip} · ` : ''}${ssrTitle}`, ssrDate);
    return;
  }

  try {
    await ensureEventAndRender(page, slug);
  } catch (err) {
    page.innerHTML = `<div class="container"><div class="alert warn">${esc(err.message)}</div></div>`;
  }
}

boot();
