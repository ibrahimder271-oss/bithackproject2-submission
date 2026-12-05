import { api, formatDateRange } from './api.js';
import { t, tl, translateStaticDom } from './i18n.js';
import { icon } from './icons.js';
import { initShell } from './shell.js';
import { esc, eventCoverUrl, formatErrorAlert, qs, toast } from './ui.js';

const KIND_LABELS = {
  student_competition: 'Compétition étudiante',
  university_collab: 'Collaboration universitaire',
  partnership: 'Partenariat & Sponsoring',
};

async function loadPublicCollaborations() {
  const compGrid = qs('#competitions-grid');
  const collabList = qs('#collaborations-list');
  const partnersStrip = qs('#partners-strip');
  const partnersGrid = qs('#partners-grid');

  try {
    const res = await api('/api/public/collaborations');
    const competitions = res.competitions || [];
    const collabs = res.collaborations || [];
    const partners = res.partners || [];

    compGrid.innerHTML = competitions.length
      ? competitions.map((ev) => {
          const slugEnc = encodeURIComponent(ev.slug);
          return `<article class="card card-interactive">
            <a href="/e/${slugEnc}" class="event-card-link">
              <div class="event-card-cover"><img src="${esc(eventCoverUrl(ev))}" alt="${esc(ev.title)}" loading="lazy"></div>
              <div class="stack-sm">
                <div class="row between">
                  <span class="chip brand">Compétition étudiante</span>
                  <span class="chip info">${esc(tl('eventFormat', ev.format || 'presential'))}</span>
                </div>
                <h3 class="mb-0">${esc(ev.title)}</h3>
                ${ev.partner_universities ? `<p class="small muted mb-0"><strong>Universités partenaires :</strong> ${esc(ev.partner_universities)}</p>` : ''}
                ${ev.competition_prizes ? `<p class="small mb-0"><strong>Prix :</strong> ${esc(ev.competition_prizes)}</p>` : ''}
              </div>
            </a>
            <div class="card-footer">
              <div class="stack-sm small muted">
                <span class="row-nowrap mono">${icon('calendar', 'icon')} ${esc(formatDateRange(ev.start_date, ev.end_date))}</span>
                <span class="row-nowrap">${icon('pin', 'icon')} ${esc(ev.location || 'UBMA Annaba')}</span>
              </div>
              <div class="row event-card-actions">
                <a class="btn sm outline" href="/e/${slugEnc}">${esc(t('details'))}</a>
                ${ev.status === 'validated' ? `<a class="btn sm" href="/register.html?event=${slugEnc}">${esc(t('ev_register_btn'))}</a>` : ''}
              </div>
            </div>
          </article>`;
        }).join('')
      : `<div class="card muted field-full">Aucune compétition étudiante ouverte pour le moment.</div>`;

    collabList.innerHTML = collabs.length
      ? collabs.map((c) => `<article class="card stack-sm">
          <div class="row between">
            <span class="chip ok">${esc(KIND_LABELS[c.kind] || c.kind)}</span>
            ${c.proposed_dates ? `<span class="small mono muted">${esc(c.proposed_dates)}</span>` : ''}
          </div>
          <h3 class="mb-0">${esc(c.title)}</h3>
          <div class="small muted"><strong>${esc(c.organization_name)}</strong>${c.city_country ? ` · ${esc(c.city_country)}` : ''}</div>
          <p class="small mb-0">${esc(c.description)}</p>
          ${c.prizes_or_contribution ? `<div class="small"><strong>Contributions / Prix :</strong> ${esc(c.prizes_or_contribution)}</div>` : ''}
          ${c.linked_event_slug ? `<div class="row end"><a class="btn outline sm" href="/e/${encodeURIComponent(c.linked_event_slug)}">Voir l'événement associé →</a></div>` : ''}
        </article>`).join('')
      : `<div class="card muted field-full">Aucune collaboration publiée pour le moment.</div>`;

    if (partners.length) {
      partnersStrip.classList.remove('hidden');
      partnersGrid.innerHTML = partners.map((p) => `<div class="card card-compact stack-sm">
        <div class="row between">
          <strong>${esc(p.name)}</strong>
          <span class="chip ${p.kind === 'co_organizer' ? 'brand' : 'info'}">${p.kind === 'co_organizer' ? 'Co-organisateur' : 'Sponsor'}</span>
        </div>
        <div class="small muted">${esc(p.event_title)}</div>
        ${p.website ? `<a class="small" href="${esc(p.website)}" target="_blank" rel="noopener">Site web →</a>` : ''}
      </div>`).join('');
    }
  } catch (err) {
    compGrid.innerHTML = formatErrorAlert(err);
  }
}

async function boot() {
  const session = await initShell({ activeNav: 'collab' });
  translateStaticDom();
  if (session?.user) {
    if (!qs('#c-contact-name').value) qs('#c-contact-name').value = session.user.full_name || '';
    if (!qs('#c-contact-email').value) qs('#c-contact-email').value = session.user.email || '';
  }

  await loadPublicCollaborations();

  const form = qs('#collab-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fb = qs('#collab-feedback');
    const btn = qs('#collab-submit-btn');
    fb.innerHTML = '';
    btn.disabled = true;
    const fd = new FormData(form);
    const body = {
      kind: fd.get('kind'),
      organization_type: fd.get('organization_type'),
      title: fd.get('title'),
      organization_name: fd.get('organization_name'),
      city_country: fd.get('city_country') || null,
      contact_name: fd.get('contact_name'),
      contact_email: fd.get('contact_email'),
      contact_phone: fd.get('contact_phone') || null,
      proposed_dates: fd.get('proposed_dates') || null,
      expected_participants: fd.get('expected_participants') ? Number(fd.get('expected_participants')) : null,
      prizes_or_contribution: fd.get('prizes_or_contribution') || null,
      description: fd.get('description'),
      objectives: fd.get('objectives') || null,
    };
    try {
      await api('/api/public/collaborations', { method: 'POST', body });
      fb.innerHTML = `<div class="alert ok">Proposition enregistrée et transmise au Rectorat et aux Facultés de l'UBMA. Vous recevrez une notification par e-mail après examen.</div>`;
      toast('Proposition de collaboration envoyée', 'ok');
      form.reset();
    } catch (err) {
      fb.innerHTML = formatErrorAlert(err);
    } finally {
      btn.disabled = false;
    }
  });
}

boot();
