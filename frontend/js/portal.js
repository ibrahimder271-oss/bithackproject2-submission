import { api, formatDateRange } from './api.js';
import { getLang, t, tl, translateStaticDom } from './i18n.js';
import { icon } from './icons.js';
import { initShell } from './shell.js';
import { cfpBadge, displayEventType, esc, eventCoverUrl, qs, qsa } from './ui.js';

let allEvents = [];
let allFaculties = [];
let activeFilter = 'all';
let searchTerm = '';
let facultyFilter = '';
let typeFilter = '';
let fromFilter = '';
let toFilter = '';
let viewMode = 'grid';

const ALL_TYPE_CODES = [
  'conf_int', 'conf_nat', 'colloque_int', 'colloque_nat', 'ecole_thematique',
  'journee_etude', 'seminaire', 'workshop', 'journee_doctorale', 'table_ronde', 'autre',
];

function injectStaticIcons() {
  qs('#sc-icon-submit').innerHTML = icon('doc', 'icon-lg');
  qs('#sc-icon-register').innerHTML = icon('award', 'icon-lg');
  qs('#sc-icon-propose').innerHTML = icon('plus', 'icon-lg');
  qs('#search-btn').innerHTML = icon('search', 'icon');
}

function applyTranslations() {
  translateStaticDom();
  const searchInput = qs('#event-search-input');
  if (searchInput) searchInput.placeholder = t('search_placeholder');
  const allBtn = qs('[data-filter="all"]');
  if (allBtn) allBtn.textContent = `${t('filter_all')} (${allEvents.length})`;
  const toggleBtn = qs('#view-toggle-btn');
  if (toggleBtn) toggleBtn.textContent = viewMode === 'agenda' ? t('view_cards_btn') : t('view_agenda_btn');
}

function matchesFilter(ev) {
  if (activeFilter === 'open' && ev.cfp_state !== 'open') return false;
  if (activeFilter === 'conf' && !['conf_nat', 'conf_int', 'colloque_nat', 'colloque_int', 'ecole_thematique'].includes(ev.type)) return false;
  if (activeFilter === 'workshop' && !['journee_etude', 'workshop', 'seminaire', 'journee_doctorale', 'table_ronde'].includes(ev.type)) return false;
  if (activeFilter === 'competition' && !ev.is_competition) return false;
  if (activeFilter === 'closed' && ev.status !== 'closed') return false;
  if (facultyFilter && String(ev.faculty_id || '') !== facultyFilter) return false;
  if (typeFilter && ev.type !== typeFilter) return false;
  if (fromFilter && ev.end_date && ev.end_date < fromFilter) return false;
  if (toFilter && ev.start_date && ev.start_date > toFilter) return false;
  if (searchTerm) {
    const hay = `${ev.title} ${ev.title_en || ''} ${ev.custom_type || ''} ${ev.partner_universities || ''} ${ev.entity_name || ''} ${ev.location || ''}`.toLowerCase();
    if (!hay.includes(searchTerm)) return false;
  }
  return true;
}

function populateAgendaFilters() {
  const facSel = qs('#filter-faculty');
  if (facSel) {
    const cur = facSel.value;
    facSel.innerHTML = [
      `<option value="">${esc(t('filter_all_faculties'))}</option>`,
      ...allFaculties.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`),
    ].join('');
    if (cur) facSel.value = cur;
  }
  const typeSel = qs('#filter-type');
  if (typeSel) {
    const cur = typeSel.value;
    typeSel.innerHTML = [
      `<option value="">${esc(t('filter_all_types'))}</option>`,
      ...ALL_TYPE_CODES.map((c) => `<option value="${c}">${esc(tl('eventType', c))}</option>`),
    ].join('');
    if (cur) typeSel.value = cur;
  }
}

function renderEvents() {
  const grid = qs('#events-grid');
  const empty = qs('#events-empty');
  const list = allEvents.filter(matchesFilter);

  const allBtn = qs('[data-filter="all"]');
  if (allBtn) allBtn.textContent = `${t('filter_all')} (${allEvents.length})`;

  if (!list.length) {
    grid.innerHTML = '';
    empty.classList.remove('hidden');
    return;
  }
  empty.classList.add('hidden');
  const today = new Date().toISOString().slice(0, 10);

  if (viewMode === 'agenda') {
    grid.className = 'card stack-sm';
    const sorted = [...list].sort((a, b) => String(a.start_date || '').localeCompare(String(b.start_date || '')));
    grid.innerHTML = `<div class="table-wrap"><table>
      <thead><tr><th>${esc(t('dates'))}</th><th>${esc(t('verify_event'))}</th><th>${esc(t('type'))}</th><th>${esc(t('agenda_entity_loc'))}</th><th>${esc(t('status'))}</th><th class="text-right">${esc(t('actions'))}</th></tr></thead>
      <tbody>
        ${sorted.map((ev) => {
          const cfp = cfpBadge(ev);
          const regOpen = ev.status === 'validated' && (!ev.end_date || ev.end_date >= today);
          const slugEnc = encodeURIComponent(ev.slug);
          return `<tr>
            <td class="mono small">${esc(formatDateRange(ev.start_date, ev.end_date))}</td>
            <td><strong><a href="/e/${slugEnc}">${esc(getLang() === 'en' && ev.title_en ? ev.title_en : ev.title)}</a></strong>${ev.is_competition ? ` <span class="chip brand">${esc(t('competition_badge'))}</span>` : ''}</td>
            <td class="small">${esc(displayEventType(ev))}</td>
            <td class="small muted">${esc(ev.entity_name || '')} · ${esc(ev.location || '')}</td>
            <td><span class="chip ${esc(cfp.tone)}">${esc(cfp.label)}</span></td>
            <td class="text-right">${regOpen ? `<a class="btn navy sm" href="/register.html?event=${slugEnc}">${esc(t('ev_register_btn'))}</a>` : `<a class="btn sm outline" href="/e/${slugEnc}">${esc(t('details'))}</a>`}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table></div>`;
    return;
  }

  grid.className = 'grid-2';
  grid.innerHTML = list.map((ev) => {
    const cfp = cfpBadge(ev);
    const typeLabel = displayEventType(ev);
    const actionLabel = ev.status === 'closed' ? t('card_proceedings_cta') : t('details');
    const regOpen = ev.status === 'validated' && (!ev.end_date || ev.end_date >= today);
    const slugEnc = encodeURIComponent(ev.slug);
    const useEn = getLang() === 'en' && ev.title_en;
    const mainTitle = useEn ? ev.title_en : ev.title;
    const rawSub = useEn ? ev.title : ev.title_en;
    const subTitle = rawSub && rawSub !== mainTitle ? rawSub : '';
    const cover = eventCoverUrl(ev);
    return `<article class="card card-interactive">
      <a href="/e/${slugEnc}" class="event-card-link">
        <div class="event-card-cover">
          <img src="${esc(cover)}" alt="${esc(mainTitle)}" loading="lazy">
        </div>
        <div class="stack-sm">
          <div class="row between">
            <div class="row">
              <span class="chip brand">${esc(typeLabel)}</span>
              ${ev.is_competition ? `<span class="chip info">${esc(t('competition_badge'))}</span>` : ''}
            </div>
            <span class="chip ${esc(cfp.tone)}">${esc(cfp.label)}</span>
          </div>
          <h3 class="mb-0">${esc(mainTitle)}</h3>
          ${subTitle ? `<p class="small muted mb-0">${esc(subTitle)}</p>` : ''}
          ${ev.partner_universities ? `<p class="small muted mb-0">${esc(ev.partner_universities)}</p>` : ''}
        </div>
      </a>
      <div class="card-footer">
        <div class="stack-sm small muted">
          <span class="row-nowrap mono">${icon('calendar', 'icon')} ${esc(formatDateRange(ev.start_date, ev.end_date))}</span>
          <span class="row-nowrap">${icon('pin', 'icon')} ${esc(ev.location || 'UBMA Annaba')} · ${esc(ev.entity_name || '')}</span>
        </div>
        <div class="row event-card-actions">
          <a class="btn sm outline" href="/e/${slugEnc}">${esc(actionLabel)}</a>
          ${regOpen ? `<a class="btn navy sm" href="/register.html?event=${slugEnc}">${esc(t('ev_register_btn'))}</a>` : ''}
        </div>
      </div>
    </article>`;
  }).join('');
}

async function boot() {
  await initShell({ activeNav: 'events' });
  injectStaticIcons();
  applyTranslations();
  populateAgendaFilters();
  window.addEventListener('ubma:langchange', () => {
    applyTranslations();
    populateAgendaFilters();
    if (allEvents.length) renderEvents();
  });

  qsa('#filter-chips .filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.filter;
      qsa('#filter-chips .filter-chip').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderEvents();
    });
  });

  qs('#filter-faculty')?.addEventListener('change', (e) => { facultyFilter = e.target.value; renderEvents(); });
  qs('#filter-type')?.addEventListener('change', (e) => { typeFilter = e.target.value; renderEvents(); });
  qs('#filter-from')?.addEventListener('change', (e) => { fromFilter = e.target.value; renderEvents(); });
  qs('#filter-to')?.addEventListener('change', (e) => { toFilter = e.target.value; renderEvents(); });
  const toggleBtn = qs('#view-toggle-btn');
  toggleBtn?.addEventListener('click', () => {
    viewMode = viewMode === 'grid' ? 'agenda' : 'grid';
    toggleBtn.textContent = viewMode === 'agenda' ? t('view_cards_btn') : t('view_agenda_btn');
    renderEvents();
  });

  const searchForm = qs('#event-search-form');
  const searchInput = qs('#event-search-input');
  searchForm.addEventListener('submit', (e) => {
    e.preventDefault();
    searchTerm = searchInput.value.trim().toLowerCase();
    renderEvents();
  });
  searchInput.addEventListener('input', () => {
    searchTerm = searchInput.value.trim().toLowerCase();
    renderEvents();
  });

  try {
    const res = await api('/api/public/events');
    allEvents = res.events || [];
    allFaculties = res.faculties || [];
    populateAgendaFilters();
    renderEvents();
  } catch (err) {
    qs('#events-grid').innerHTML = `<div class="alert danger">${esc(err.message)}</div>`;
  }
}

boot();
