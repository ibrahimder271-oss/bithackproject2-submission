import { api, formatDateRange } from './api.js';
import { getLang, onLangChange, t, tl, translateStaticDom } from './i18n.js';
import { icon } from './icons.js';
import { initShell } from './shell.js';
import { esc, formatErrorAlert, qs } from './ui.js';

let loadedProfile = null;

function renderCv(data) {
  const { member: m, committees = [] } = data;
  const cv = m.cv || {};
  const lang = getLang();
  const bio = lang === 'en' && cv.bio_en ? cv.bio_en : (cv.bio_fr || cv.bio_en || '');
  const initials = String(m.full_name || 'UB')
    .replace(/^(Pr\.|Dr\.|Mme|M\.)\s+/i, '')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase();

  const domainsHtml = (cv.domains || []).length
    ? `<div class="row">${cv.domains.map((d) => `<span class="chip info">${esc(d)}</span>`).join('')}</div>`
    : `<p class="muted small mb-0">${esc(t('none'))}</p>`;

  const eduHtml = (cv.education || []).length
    ? `<ul class="cv-list">${cv.education.map((ed) => `
        <li>
          <span class="cv-year mono">${esc(ed.year || '')}</span>
          <div><strong>${esc(ed.degree || '')}</strong><div class="small muted">${esc(ed.institution || '')}</div></div>
        </li>`).join('')}</ul>`
    : `<p class="muted small mb-0">${esc(t('none'))}</p>`;

  const expHtml = (cv.experience || []).length
    ? `<ul class="cv-list">${cv.experience.map((ex) => `
        <li>
          <span class="cv-year mono">${esc(ex.period || '')}</span>
          <div><strong>${esc(ex.role || '')}</strong><div class="small muted">${esc(ex.place || '')}</div></div>
        </li>`).join('')}</ul>`
    : `<p class="muted small mb-0">${esc(t('none'))}</p>`;

  const pubsHtml = (cv.publications || []).length
    ? `<ol class="cv-pubs">${cv.publications.map((p) => `
        <li>
          <strong>${esc(p.title || '')}</strong>
          <div class="small muted">${esc(p.venue || '')}${p.year ? ` · <span class="mono">${esc(p.year)}</span>` : ''}</div>
        </li>`).join('')}</ol>`
    : `<p class="muted small mb-0">${esc(t('none'))}</p>`;

  return `
    <section class="cv-hero">
      <div class="cv-hero-inner">
        <nav aria-label="Fil d'Ariane" class="breadcrumb cv-breadcrumb">
          <a href="/">${esc(t('home'))}</a>
          <span aria-hidden="true">›</span>
          <span>${esc(t('ev_committee'))}</span>
          <span aria-hidden="true">›</span>
          <span>${esc(m.full_name)}</span>
        </nav>
        <div class="cv-header-row">
          <div class="cv-avatar" aria-hidden="true">${esc(initials)}</div>
          <div class="stack-sm">
            <div class="row">
              <span class="chip brand">${esc(m.academic_title || '')}</span>
              ${m.lab_unit ? `<span class="chip ok">${esc(m.lab_unit)}</span>` : ''}
            </div>
            <h1 class="mb-0">${esc(m.full_name)}</h1>
            <div class="cv-affil">${esc(m.institution)}${cv.campus ? ` · ${esc(cv.campus)}` : ''}</div>
          </div>
        </div>
      </div>
    </section>

    <div class="container">
      <div class="layout-side">
        <div class="stack">
          <section class="card stack-sm">
            <h2 class="mb-0">${esc(t('cv_bio_title'))}</h2>
            <p class="mb-0">${esc(bio)}</p>
          </section>

          <section class="card stack-sm">
            <h2 class="mb-0">${esc(t('cv_domains_title'))}</h2>
            ${domainsHtml}
          </section>

          <section class="card stack-sm">
            <h2 class="mb-0">${esc(t('cv_experience_title'))}</h2>
            ${expHtml}
          </section>

          <section class="card stack-sm">
            <h2 class="mb-0">${esc(t('cv_education_title'))}</h2>
            ${eduHtml}
          </section>

          <section class="card stack-sm">
            <h2 class="mb-0">${esc(t('cv_publications_title'))}</h2>
            ${pubsHtml}
          </section>
        </div>

        <aside class="stack">
          <section class="card stack-sm">
            <h2 class="mb-0">${esc(t('cv_inst_title'))}</h2>
            <dl class="kv">
              <dt>${esc(t('institution'))}</dt><dd>${esc(m.institution)}</dd>
              ${cv.faculty ? `<dt>${esc(t('cv_faculty'))}</dt><dd>${esc(cv.faculty)}</dd>` : ''}
              ${cv.department ? `<dt>${esc(t('cv_department'))}</dt><dd>${esc(cv.department)}</dd>` : ''}
              ${m.lab_unit ? `<dt>${esc(t('cv_lab'))}</dt><dd>${esc(m.lab_unit)}</dd>` : ''}
              ${cv.campus ? `<dt>${esc(t('cv_campus'))}</dt><dd>${esc(cv.campus)}</dd>` : ''}
              ${cv.orcid ? `<dt>ORCID / ID</dt><dd class="mono">${esc(cv.orcid)}</dd>` : ''}
              ${cv.supervision ? `<dt>${esc(t('cv_supervision'))}</dt><dd>${esc(cv.supervision)}</dd>` : ''}
            </dl>
          </section>

          <section class="card stack-sm">
            <h2 class="mb-0">${esc(t('cv_committees_title'))}</h2>
            <div class="stack-sm">
              ${committees.map((c) => `
                <a href="/e/${encodeURIComponent(c.event_slug)}" class="card-soft stack-sm cv-event-card">
                  <div class="row between">
                    <span class="chip brand">${esc(tl('eventType', c.event_type))}</span>
                    <span class="chip ${c.committee_role === 'chair' ? 'ok' : ''}">${esc(c.committee_role === 'chair' ? t('ev_chair_badge') : t('reviewer_label'))}</span>
                  </div>
                  <strong>${esc(lang === 'en' && c.event_title_en ? c.event_title_en : c.event_title)}</strong>
                  <div class="small muted">${esc(formatDateRange(c.start_date, c.end_date))}</div>
                </a>`).join('')}
            </div>
          </section>

          <a href="/" class="btn outline block">${icon('arrowLeft', 'icon')} ${esc(t('back_portal'))}</a>
        </aside>
      </div>
    </div>`;
}

async function boot() {
  await initShell({ activeNav: 'events' });
  translateStaticDom();
  const root = qs('#cv-root');
  const params = new URLSearchParams(window.location.search);
  const id = params.get('id');

  if (!id || !/^\d+$/.test(id)) {
    root.innerHTML = `<div class="container"><div class="alert warn">${esc(t('cv_not_found'))}</div></div>`;
    return;
  }

  const render = () => {
    if (!loadedProfile) return;
    document.title = `${loadedProfile.member.full_name} — CV · UBMA`;
    root.innerHTML = renderCv(loadedProfile);
  };

  onLangChange(() => {
    translateStaticDom();
    render();
  });

  try {
    loadedProfile = await api(`/api/public/members/${id}`);
    render();
  } catch (err) {
    root.innerHTML = `<div class="container">${formatErrorAlert(err)}<div class="mt-1"><a href="/" class="btn outline">${esc(t('back_portal'))}</a></div></div>`;
  }
}

boot();
