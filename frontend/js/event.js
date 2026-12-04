import { api, formatDateRange, formatDateTime, formatMoney } from './api.js';
import { getLang, onLangChange, t, tl, translateStaticDom } from './i18n.js';
import { initShell, setSubbar } from './shell.js';
import { cfpBadge, esc, eventCoverUrl, qs } from './ui.js';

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
    ? `<ul class="list-plain">${ev.committee.map((m) => `
        <li><strong>${esc(m.full_name)}</strong> — <span class="muted">${esc(m.affiliation)}</span> <span class="chip ${['chair', 'org_chair'].includes(m.role) ? 'brand' : ''}">${esc(tl('committeeRole', m.role))}</span></li>`).join('')}</ul>`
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

  return `<section class="hero">
    <div class="inner hero-cover-grid">
      <div>
        <div class="row mb-1">
          <span class="chip brand">${esc(tl('eventType', ev.type))}</span>
          <span class="chip info">${esc(tl('eventFormat', ev.format || 'presential'))}</span>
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
      <div class="hero-cover-frame">
        <img src="${esc(eventCoverUrl(ev))}" alt="${esc(displayTitle)}">
      </div>
    </div>
  </section>
  <div class="container">
    <div class="layout-side">
      <div class="stack">
        <section class="card">
          <h2>${esc(t('ev_presentation'))}</h2>
          <p>${esc(displayDesc || t('none'))}</p>
          ${ev.objectives ? `<div><h3>${esc(t('ev_objectives'))}</h3><p>${esc(ev.objectives)}</p></div>` : ''}
        </section>
        ${speakersHtml ? `<section class="card"><h2>Conférenciers invités</h2>${speakersHtml}</section>` : ''}
        <section class="card"><h2>${esc(t('ev_themes'))}</h2>${themesHtml}</section>
        <section class="card"><h2>${esc(t('ev_program'))}</h2>${programHtml}</section>
        <section class="card"><h2>${esc(t('ev_committee'))}</h2>${committeeHtml}</section>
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
        ${accHtml}
        ${pubHtml}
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
  setSubbar(`${tl('eventType', loadedEvent.type)} · ${titleText}`, `${formatDateRange(loadedEvent.start_date, loadedEvent.end_date)} · ${tl('eventFormat', loadedEvent.format || 'presential')}`);
  page.innerHTML = renderPublicEvent(loadedEvent);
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
