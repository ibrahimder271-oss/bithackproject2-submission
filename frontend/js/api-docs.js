import { api } from './api.js';
import { onLangChange, t, translateStaticDom } from './i18n.js';
import { initShell } from './shell.js';
import { esc, formatErrorAlert, qs, qsa } from './ui.js';

let loadedSpec = null;
let loadedEntries = [];
let currentTag = 'ALL';
let query = '';

function methodTone(m) {
  const up = m.toUpperCase();
  if (up === 'GET') return 'info';
  if (up === 'POST') return 'ok';
  if (up === 'PUT') return 'warn';
  if (up === 'DELETE') return 'danger';
  return '';
}

function paintList() {
  const list = qs('#api-list');
  if (!list) return;
  const filtered = loadedEntries.filter((e) => {
    if (currentTag !== 'ALL' && !(e.tags || []).includes(currentTag)) return false;
    if (query && !`${e.path} ${e.summary || ''} ${e.description || ''}`.toLowerCase().includes(query)) return false;
    return true;
  });
  list.innerHTML = filtered.map((e) => {
    const resps = Object.entries(e.responses || {}).map(([code, r]) => `<span class="chip">${esc(code)}: ${esc(r.description || '')}</span>`).join(' ');
    const params = (e.parameters || []).map((p) => `<li class="mono small">${esc(p.name)} (${esc(p.in)}) ${p.required ? '*' : ''}</li>`).join('');
    return `<details class="card card-compact">
      <summary class="row between pointer">
        <span class="row">
          <span class="chip ${methodTone(e.method)}">${esc(e.method)}</span>
          <strong class="mono">${esc(e.path)}</strong>
          <span class="small muted">${esc(e.summary || '')}</span>
        </span>
        <span class="chip">${esc((e.tags || [])[0] || '')}</span>
      </summary>
      <div class="stack-sm mt-1">
        ${e.description ? `<p class="small mb-0">${esc(e.description)}</p>` : ''}
        ${params ? `<ul class="list-plain">${params}</ul>` : ''}
        <div class="row">${resps}</div>
      </div>
    </details>`;
  }).join('') || `<div class="card muted">${esc(t('api_none'))}</div>`;
}

function renderSpec() {
  const root = qs('#api-root');
  if (!loadedSpec) return;
  const tags = [{ key: 'ALL', label: t('filter_all') }, ...(loadedSpec.tags || []).map((tg) => ({ key: tg.name, label: tg.name }))];

  root.innerHTML = `
    <div class="card stack-sm">
      <div class="row between">
        <div><strong>${esc(loadedSpec.info?.title)}</strong> <span class="chip brand">v${esc(loadedSpec.info?.version)}</span></div>
        <span class="small muted">${esc(t('api_ops', { n: loadedEntries.length }))}</span>
      </div>
      <p class="small muted mb-0">${esc(loadedSpec.info?.description || '').replace(/\n/g, '<br>')}</p>
    </div>

    <div class="row between">
      <div class="row" id="api-tags">
        ${tags.map((tg) => `<button type="button" class="filter-chip" data-tag="${esc(tg.key)}" aria-pressed="${currentTag === tg.key}">${esc(tg.label)}</button>`).join('')}
      </div>
      <input id="api-search" type="search" placeholder="${esc(t('api_filter_ph'))}" value="${esc(query)}" class="w-md">
    </div>

    <div id="api-list" class="stack-sm"></div>`;

  paintList();

  qsa('#api-tags .filter-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentTag = btn.dataset.tag;
      qsa('#api-tags .filter-chip').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      paintList();
    });
  });

  qs('#api-search').addEventListener('input', (e) => {
    query = e.target.value.trim().toLowerCase();
    paintList();
  });
}

async function boot() {
  await initShell({ activeNav: 'api' });
  translateStaticDom();
  onLangChange(() => {
    translateStaticDom();
    if (loadedSpec) renderSpec();
  });

  try {
    loadedSpec = await api('/openapi.json');
    loadedEntries = [];
    for (const [path, methods] of Object.entries(loadedSpec.paths || {})) {
      for (const [method, op] of Object.entries(methods)) {
        loadedEntries.push({ path, method: method.toUpperCase(), ...op });
      }
    }
    renderSpec();
  } catch (err) {
    qs('#api-root').innerHTML = formatErrorAlert(err);
  }
}

boot();
