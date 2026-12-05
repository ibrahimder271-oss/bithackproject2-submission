import { cfpState, publicEvent } from '@/lib/events';
import { FORMAT_LABELS, eventTypeLabel, formatDate, formatDateTime, formatMoney } from '@/lib/labels';
import { accommodationOffers, eventOpenForRegistration } from '@/lib/registrations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function cfpChip(ev) {
  if (ev.status === 'closed') return { label: 'Terminé', tone: 'info' };
  const state = cfpState(ev);
  if (state === 'open') return { label: 'Appel ouvert', tone: 'ok' };
  if (state === 'upcoming') return { label: 'Appel à venir', tone: 'warn' };
  return { label: 'Appel clos', tone: '' };
}

function renderEventHtml(ev, accommodation) {
  const cfp = cfpChip(ev);
  const cfpStatus = cfpState(ev);
  const regOpen = eventOpenForRegistration(ev);
  const sameDay = ev.start_date === ev.end_date;
  const dateRange = sameDay ? formatDate(ev.start_date) : `${formatDate(ev.start_date)} → ${formatDate(ev.end_date)}`;
  const slugEnc = encodeURIComponent(ev.slug);

  const themesHtml = ev.themes.length
    ? `<ol>${ev.themes.map((th) => `<li>${esc(th.title)}</li>`).join('')}</ol>`
    : '<p class="muted">—</p>';

  const programHtml = ev.program.length
    ? ev.program.map((s) => `
      <div class="program-session">
        <h3 class="mb-0">${esc(s.title)}</h3>
        <p class="muted small">${esc(formatDate(s.day))} · ${esc(s.start_time)}–${esc(s.end_time)}${s.room ? ` · ${esc(s.room)}` : ''}${s.chair_name ? ` · Président(e) : ${esc(s.chair_name)}` : ''}</p>
        ${s.items.map((it) => `
          <div class="program-item">
            <span class="mono">${esc(it.start_time)}–${esc(it.end_time)}</span>
            <span><strong>${esc(it.title)}</strong><br><span class="muted small">${esc(it.presenter_name)}</span></span>
          </div>`).join('')}
      </div>`).join('')
    : '<p class="muted">Le programme sera publié à partir des communications acceptées.</p>';

  const committeeHtml = ev.committee.length
    ? `<ul class="list-plain">${ev.committee.map((m) => {
        const nameHtml = m.committee === 'scientific' && m.user_id
          ? `<a href="/cv.html?id=${encodeURIComponent(m.user_id)}" class="committee-link"><strong>${esc(m.full_name)}</strong></a>`
          : `<strong>${esc(m.full_name)}</strong>`;
        return `
      <li>${nameHtml} — <span class="muted">${esc(m.affiliation)}</span>${m.role === 'chair' ? ' <span class="chip brand">Président(e)</span>' : ''}</li>`;
      }).join('')}</ul>`
    : '<p class="muted">—</p>';

  const feesHtml = ['presenter', 'listener', 'student']
    .map((cat) => {
      const fee = ev.fees.find((f) => f.category === cat);
      if (!fee) return '';
      const labels = { presenter: 'Présentateur', listener: 'Auditeur', student: 'Étudiant' };
      return `<li class="row between"><span>${esc(labels[cat])}</span><strong>${esc(formatMoney(fee.amount))}</strong></li>`;
    })
    .join('');

  const accommodationHtml = accommodation.length
    ? `<section class="card" aria-labelledby="h-ev.accommodation">
        <h2 id="h-ev.accommodation">Hébergement en résidence universitaire</h2>
        <ul class="list-plain">${accommodation.map((o) => `
          <li><strong>${esc(o.residence_name)}</strong><br>
          <span class="muted small">${esc(formatMoney(o.price_per_night))} / nuit · </span>
          ${o.remaining > 0 ? `<span class="chip ok">${esc(o.remaining)} places restantes</span>` : '<span class="chip danger">Complet</span>'}</li>`).join('')}
        </ul>
      </section>`
    : '';

  const publicationsHtml = (ev.asjp_doi || ev.bib_reference)
    ? `<section class="card" aria-labelledby="h-ev.publications">
        <h2 id="h-ev.publications">Publications</h2>
        <dl class="kv">
          ${ev.asjp_doi ? `<dt>DOI (ASJP)</dt><dd class="mono">${esc(ev.asjp_doi)}</dd>` : ''}
          ${ev.bib_reference ? `<dt>BIB</dt><dd class="mono">${esc(ev.bib_reference)}</dd>` : ''}
        </dl>
      </section>`
    : '';

  const partnersHtml = ev.partners?.length
    ? `<section class="card"><h2>Co-organisateurs &amp; Sponsors</h2><ul class="list-plain">${ev.partners.map((p) => `
        <li class="row between"><span><strong>${esc(p.name)}</strong></span><span class="chip">${esc(p.kind === 'co_organizer' ? 'Co-organisateur' : 'Sponsor')}</span></li>`).join('')}</ul></section>`
    : '';
  const compHtml = ev.is_competition
    ? `<section class="card stack-sm"><h2>Compétition étudiante &amp; Collaboration</h2>
        ${ev.partner_universities ? `<p class="mb-0"><strong>Partenaires :</strong> ${esc(ev.partner_universities)}</p>` : ''}
        ${ev.competition_prizes ? `<p class="mb-0"><strong>Prix :</strong> ${esc(ev.competition_prizes)}</p>` : ''}
        ${ev.competition_rules ? `<p class="small muted mb-0"><strong>Règlement :</strong> ${esc(ev.competition_rules)}</p>` : ''}
      </section>`
    : '';
  const altTitle = ev.title_en && ev.title_en !== ev.title ? ev.title_en : '';
  const hasCover = Boolean(ev.cover_image);

  return `<section class="hero">
    ${hasCover ? `<img class="hero-bg-img" src="${esc(ev.cover_image)}" alt=""><div class="hero-bg-scrim" aria-hidden="true"></div>` : ''}
    <div class="inner">
      <div class="row mb-1">
        <span class="chip brand">${esc(eventTypeLabel(ev))}</span>
        <span class="chip info">${esc(FORMAT_LABELS[ev.format || 'presential'] || ev.format || 'Présentiel')}</span>
        ${ev.is_competition ? '<span class="chip ok">Compétition étudiante</span>' : ''}
        <span class="chip ${esc(cfp.tone)}">${esc(cfp.label)}</span>
      </div>
      <h1>${esc(ev.title)}</h1>
      ${altTitle ? `<p class="muted mb-1">${esc(altTitle)}</p>` : ''}
      <div class="meta">
        <span>${esc(dateRange)}</span>
        <span>${esc(ev.location || '—')}${ev.room ? ` · ${esc(ev.room.name)}` : ''}</span>
        <span>${esc(ev.entity_name)}</span>
      </div>
      <div class="actions">
        ${regOpen ? `<a class="btn light" href="/register.html?event=${slugEnc}">S’inscrire</a>` : ''}
        ${cfpStatus === 'open' ? `<a class="btn outline-light" href="/app.html#/submit/${slugEnc}">Soumettre une communication</a>` : ''}
      </div>
    </div>
  </section>
  <div class="container">
    <div class="layout-side">
      <div class="stack">
        <section class="card" aria-labelledby="h-ev.about">
          <h2 id="h-ev.about">Présentation</h2>
          <p>${esc(ev.description || '—')}</p>
          ${ev.objectives ? `<div><h3>Objectifs</h3><p>${esc(ev.objectives)}</p></div>` : ''}
        </section>
        ${compHtml}
        <section class="card" aria-labelledby="h-ev.themes">
          <h2 id="h-ev.themes">Thèmes</h2>
          ${themesHtml}
        </section>
        <section class="card" aria-labelledby="h-ev.program">
          <h2 id="h-ev.program">Programme</h2>
          ${programHtml}
        </section>
        <section class="card" aria-labelledby="h-ev.committee">
          <h2 id="h-ev.committee">Comité scientifique</h2>
          ${committeeHtml}
        </section>
      </div>
      <aside class="stack" aria-label="Dates clés">
        <section class="card" aria-labelledby="h-ev.dates">
          <h2 id="h-ev.dates">Dates clés</h2>
          <dl class="kv">
            <dt>Ouverture de l’appel</dt><dd>${esc(formatDateTime(ev.cfp_open_date))}</dd>
            <dt>Date limite de soumission</dt><dd>${esc(formatDateTime(ev.cfp_deadline))}</dd>
            <dt>Notification aux auteurs</dt><dd>${esc(formatDateTime(ev.review_deadline))}</dd>
            <dt>Dates</dt><dd>${esc(dateRange)}</dd>
          </dl>
          ${ev.submission_format ? `<p class="small mt-1 mb-0"><strong>Format des soumissions : </strong>${esc(ev.submission_format)}</p>` : ''}
        </section>
        <section class="card" aria-labelledby="h-ev.fees">
          <h2 id="h-ev.fees">Tarifs d’inscription</h2>
          <ul class="list-plain">${feesHtml}</ul>
        </section>
        ${partnersHtml}
        ${accommodationHtml}
        ${publicationsHtml}
        ${regOpen ? `<a class="btn lg block" href="/register.html?event=${slugEnc}">S’inscrire</a>` : ''}
        <p class="small muted">Organisation : ${esc(ev.organizer_name)}</p>
      </aside>
    </div>
  </div>`;
}

function pageShell({ title, description, bodyHtml, slug = '' }) {
  return `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)}</title>
  <meta name="description" content="${esc(description)}">
  <link rel="icon" href="/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="/css/style.css">
  <script type="module" src="/js/event.js"></script>
</head>
<body>
  <header class="site-header" id="site-header"></header>
  <main id="main" tabindex="-1">
    <div id="page"${slug ? ` data-ssr-slug="${esc(slug)}"` : ''}>${bodyHtml}</div>
  </main>
  <footer class="site-footer" id="site-footer"></footer>
</body>
</html>`;
}

export async function GET(_request, ctx) {
  const { slug } = await ctx.params;
  if (!/^[a-z0-9-]{3,120}$/.test(String(slug || ''))) {
    return new Response(
      pageShell({
        title: 'Manifestation scientifique',
        description: 'Événement scientifique universitaire.',
        bodyHtml: '<div class="container"><div class="alert warn">Événement introuvable ou pas encore publié.</div></div>',
      }),
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
    );
  }

  const ev = await publicEvent(slug);
  if (!ev) {
    return new Response(
      pageShell({
        title: 'Manifestation scientifique',
        description: 'Événement scientifique universitaire.',
        bodyHtml: '<div class="container"><div class="alert warn">Événement introuvable ou pas encore publié.</div></div>',
      }),
      { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
    );
  }

  const accommodation = (await accommodationOffers(ev._id)).map((o) => ({
    id: o.id,
    residence_name: o.residence_name,
    price_per_night: o.price_per_night,
    remaining: Math.max(0, Number(o.remaining)),
  }));

  const html = pageShell({
    title: ev.title,
    description: (ev.description || ev.title).slice(0, 160),
    bodyHtml: renderEventHtml(ev, accommodation),
    slug: ev.slug,
  });

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
    },
  });
}
