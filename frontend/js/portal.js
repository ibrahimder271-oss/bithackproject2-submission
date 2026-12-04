import { api, formatDateRange } from './api.js';
import { getLang, t, tl, translateStaticDom } from './i18n.js';
import { icon } from './icons.js';
import { initShell } from './shell.js';
import { cfpBadge, esc, eventCoverUrl, qs, qsa } from './ui.js';

let allEvents = [];
let activeFilter = 'all';
let searchTerm = '';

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
}

function matchesFilter(ev) {
  if (activeFilter === 'open' && ev.cfp_state !== 'open') return false;
  if (activeFilter === 'conf' && !['conf_nat', 'conf_int', 'colloque_nat', 'colloque_int', 'ecole_thematique'].includes(ev.type)) return false;
  if (activeFilter === 'workshop' && !['journee_etude', 'workshop', 'seminaire', 'journee_doctorale', 'table_ronde'].includes(ev.type)) return false;
  if (activeFilter === 'closed' && ev.status !== 'closed') return false;
  if (searchTerm) {
    const hay = `${ev.title} ${ev.title_en || ''} ${ev.entity_name || ''} ${ev.location || ''}`.toLowerCase();
    if (!hay.includes(searchTerm)) return false;
  }
  return true;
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
  grid.innerHTML = list.map((ev) => {
    const cfp = cfpBadge(ev);
    const typeLabel = tl('eventType', ev.type);
    const actionLabel = ev.status === 'closed' ? t('card_proceedings_cta') : t('card_details_cta');
    const useEn = getLang() === 'en' && ev.title_en;
    const mainTitle = useEn ? ev.title_en : ev.title;
    const rawSub = useEn ? ev.title : ev.title_en;
    const subTitle = rawSub && rawSub !== mainTitle ? rawSub : '';
    const cover = eventCoverUrl(ev);
    return `<a href="/e/${encodeURIComponent(ev.slug)}" class="card card-interactive">
      <div class="event-card-cover">
        <img src="${esc(cover)}" alt="${esc(mainTitle)}" loading="lazy">
      </div>
      <div class="stack-sm">
        <div class="row between">
          <span class="chip brand">${esc(typeLabel)}</span>
          <span class="chip ${esc(cfp.tone)}">${esc(cfp.label)}</span>
        </div>
        <h3 class="mb-0">${esc(mainTitle)}</h3>
        ${subTitle ? `<p class="small muted mb-0">${esc(subTitle)}</p>` : ''}
      </div>
      <div class="card-footer">
        <div class="stack-sm small muted">
          <span class="row-nowrap mono">${icon('calendar', 'icon')} ${esc(formatDateRange(ev.start_date, ev.end_date))}</span>
          <span class="row-nowrap">${icon('pin', 'icon')} ${esc(ev.location || 'UBMA Annaba')} · ${esc(ev.entity_name || '')}</span>
        </div>
        <span class="row-nowrap small"><strong>${esc(actionLabel)}</strong> ${icon('arrowRight', 'icon')}</span>
      </div>
    </a>`;
  }).join('');
}

async function boot() {
  await initShell({ activeNav: 'events' });
  injectStaticIcons();
  applyTranslations();
  window.addEventListener('ubma:langchange', () => {
    applyTranslations();
    if (allEvents.length) renderEvents();
  });

  qsa('#filter-chips .filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.filter;
      qsa('#filter-chips .filter-chip').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderEvents();
    });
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
    renderEvents();
  } catch (err) {
    qs('#events-grid').innerHTML = `<div class="alert danger">${esc(err.message)}</div>`;
  }
}

boot();
