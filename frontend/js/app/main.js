import { onLangChange, t, translateStaticDom } from '../i18n.js';
import { initShell } from '../shell.js';
import { esc, qs } from '../ui.js';
import { renderDashboard } from './dashboard.js';
import { renderEventForm } from './eventForm.js';
import { renderEventDetail } from './eventDetail.js';
import { renderSubmitPaper } from './submitPaper.js';
import { renderSubmissionsList, renderSubmissionDetail } from './submissions.js';
import { renderReviewsList, renderReviewDetail } from './reviews.js';
import { renderCheckin } from './checkin.js';
import { renderNotifications } from './notifications.js';

let session = null;

function currentRoute() {
  const hash = window.location.hash.replace(/^#/, '') || '/';
  return hash.startsWith('/') ? hash : `/${hash}`;
}

function renderSubnav(route) {
  const u = session.user;
  const showSubmissions = u.submissions > 0 || ['A1', 'A2', 'N4', 'EXT'].includes(u.role);
  const showReviews = u.reviews > 0 || u.committees > 0 || u.role === 'EXT';
  const showCheckin = u.is_logistics || u.can_create_event;

  const links = [
    { href: '#/', match: (r) => r === '/' || r === '/dashboard', label: t('ws_dashboard') },
    ...(u.can_create_event ? [{ href: '#/events/new', match: (r) => r === '/events/new', label: t('ws_propose') }] : []),
    ...(showSubmissions ? [{ href: '#/submissions', match: (r) => r.startsWith('/submissions') || r.startsWith('/submit'), label: t('ws_submissions') }] : []),
    ...(showReviews ? [{ href: '#/reviews', match: (r) => r.startsWith('/reviews'), label: t('ws_reviews') }] : []),
    ...(showCheckin ? [{ href: '#/checkin', match: (r) => r === '/checkin', label: t('ws_checkin') }] : []),
  ];

  qs('#app-subnav').innerHTML = `
    <div class="subnav-inner">
      ${links.map((l) => `<a href="${l.href}" class="tab-btn${l.match(route) ? ' active' : ''}">${esc(l.label)}</a>`).join('')}
    </div>`;
}

async function dispatch() {
  const route = currentRoute();
  renderSubnav(route);
  const container = qs('#app-view');
  container.innerHTML = `<div class="card muted">${esc(t('loading'))}</div>`;

  const ctx = { session, container, navigate: (to) => { window.location.hash = to; } };

  let m;
  if (route === '/' || route === '/dashboard') {
    await renderDashboard(ctx);
  } else if (route === '/events/new') {
    await renderEventForm(ctx);
  } else if ((m = route.match(/^\/events\/(\d+)\/submissions$/))) {
    await renderEventDetail(ctx, Number(m[1]), 'submissions');
  } else if ((m = route.match(/^\/events\/(\d+)\/requests$/))) {
    await renderEventDetail(ctx, Number(m[1]), 'requests');
  } else if ((m = route.match(/^\/events\/(\d+)\/collaborators$/))) {
    await renderEventDetail(ctx, Number(m[1]), 'collaborators');
  } else if ((m = route.match(/^\/events\/(\d+)$/))) {
    await renderEventDetail(ctx, Number(m[1]));
  } else if ((m = route.match(/^\/submit\/([^/]+)$/))) {
    await renderSubmitPaper(ctx, decodeURIComponent(m[1]));
  } else if (route === '/submissions') {
    await renderSubmissionsList(ctx);
  } else if ((m = route.match(/^\/submissions\/(\d+)$/))) {
    await renderSubmissionDetail(ctx, Number(m[1]));
  } else if (route === '/reviews') {
    await renderReviewsList(ctx);
  } else if ((m = route.match(/^\/reviews\/(\d+)$/))) {
    await renderReviewDetail(ctx, Number(m[1]));
  } else if (route === '/checkin') {
    await renderCheckin(ctx);
  } else if (route === '/notifications') {
    await renderNotifications(ctx);
  } else {
    container.innerHTML = `<div class="alert warn">${esc(t('not_found_page'))} <a href="#/">${esc(t('ws_dashboard'))}</a></div>`;
  }
}

async function boot() {
  session = await initShell({ activeNav: 'workspace' });
  translateStaticDom();
  if (!session?.user) {
    const next = `${window.location.pathname}${window.location.hash}`;
    window.location.href = `/login.html?next=${encodeURIComponent(next)}`;
    return;
  }
  window.addEventListener('hashchange', dispatch);
  onLangChange(() => {
    translateStaticDom();
    dispatch();
  });
  await dispatch();
}

boot();
