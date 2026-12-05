/**
 * En-tête institutionnel UBMA, barre de navigation, sélecteur de langue et pied de page.
 */
import { api } from './api.js';
import { applyDocumentLang, getLang, setLang, t, tl, translateStaticDom } from './i18n.js';
import { icon } from './icons.js';
import { esc, toast } from './ui.js';

let cachedSession = null;

export async function getSession(force = false) {
  if (cachedSession && !force) return cachedSession;
  try {
    cachedSession = await api('/api/auth/me');
  } catch {
    cachedSession = { user: null, demo_mode: false };
  }
  return cachedSession;
}

export function clearSessionCache() {
  cachedSession = null;
}

function renderHeader(session, opts) {
  const { activeNav = '', subbarLeft, subbarRight } = opts;
  const user = session?.user;
  const lang = getLang();

  const navItems = [
    { id: 'events', href: '/', label: t('nav_events') },
    { id: 'collab', href: '/collaborations', label: t('nav_collab') },
    { id: 'verify', href: '/verifier', label: t('nav_verify') },
    { id: 'workspace', href: '/app', label: t('nav_workspace') },
  ];

  const navHtml = navItems.map((n) => (
    `<a href="${n.href}" class="nav-link${activeNav === n.id ? ' active' : ''}">${esc(n.label)}</a>`
  )).join('');

  const langHtml = ['fr', 'en', 'ar'].map((l) => (
    `<button type="button" class="lang-btn" data-lang="${l}" aria-pressed="${lang === l}">${l.toUpperCase()}</button>`
  )).join('');

  const userArea = user
    ? `<a href="/app.html#/notifications" class="header-ghost-btn" title="Notifications">
         ${icon('bell', 'icon')}
         ${user.unread > 0 ? `<span class="notif-badge">${user.unread}</span>` : ''}
       </a>
       <a href="/app" class="header-pill-btn">
         ${icon('user', 'icon')}
         <span>${esc(user.full_name)}</span>
       </a>
       <button type="button" id="ubma-logout-btn" class="header-ghost-btn" title="${esc(t('logout'))}">
         ${icon('logout', 'icon')}
       </button>`
    : `<a href="/login.html" class="header-pill-btn">
         ${icon('user', 'icon')}
         <span>${esc(t('login'))}</span>
       </a>`;

  const defaultLeft = user
    ? `${tl('role', user.role)} · ${user.institution || 'UBMA'}`
    : `${t('uni_name')} · ${t('portal_sub')}`;
  const defaultRight = user
    ? (user.email || '')
    : `${t('nav_events')} · ${t('nav_verify')}`;

  const subbarHtml = `
    <div id="ubma-subbar" class="header-subbar">
      <div class="header-subbar-inner">
        <span id="ubma-subbar-left">${esc(subbarLeft || defaultLeft)}</span>
        <span id="ubma-subbar-right" class="mono">${esc(subbarRight || defaultRight)}</span>
      </div>
    </div>`;

  return `
    <div class="header-main">
      <a href="/" class="brand-link">
        <img src="/assets/ubma-logo.png" alt="Logo UBMA" class="brand-logo">
        <div class="brand-text">
          <span class="brand-title">${esc(t('uni_name'))}</span>
          <span class="brand-sub">${esc(t('portal_sub'))}</span>
        </div>
      </a>
      <nav class="primary-nav" aria-label="Navigation principale">${navHtml}</nav>
      <div class="header-actions">
        <div class="lang-switch" role="group" aria-label="Choix de langue">${langHtml}</div>
        ${userArea}
        <button type="button" id="ubma-mobile-toggle" class="mobile-menu-btn" aria-expanded="false" aria-label="Menu">
          ${icon('menu', 'icon')}
        </button>
      </div>
    </div>
    <div id="ubma-mobile-nav" class="mobile-nav">${navHtml}</div>
    ${subbarHtml}`;
}

function renderFooter() {
  return `
    <div class="footer-inner">
      <div class="row">
        <img src="/assets/ubma-logo.png" alt="UBMA" class="brand-logo">
        <div>
          <strong>${esc(t('uni_name'))}</strong>
          <div class="small muted">${esc(t('campus_line'))}</div>
        </div>
      </div>
      <div class="footer-right">
        <div class="footer-socials" aria-label="Réseaux sociaux UBMA">
          <a href="https://www.facebook.com/UbmaOfficial/?locale=fr_FR" target="_blank" rel="noopener noreferrer" class="footer-social-link" aria-label="Facebook UBMA" title="Facebook">${icon('facebook', 'icon')}</a>
          <a href="https://www.instagram.com/ubma.official/?hl=fr" target="_blank" rel="noopener noreferrer" class="footer-social-link" aria-label="Instagram UBMA" title="Instagram">${icon('instagram', 'icon')}</a>
        </div>
        <div class="small muted">${esc(t('footer_right'))}</div>
      </div>
    </div>`;
}

export function setSubbar(left, right = '') {
  const leftEl = document.getElementById('ubma-subbar-left');
  const rightEl = document.getElementById('ubma-subbar-right');
  if (leftEl && left != null) leftEl.textContent = left;
  if (rightEl && right != null) rightEl.textContent = right;
}

export async function initShell(opts = {}) {
  applyDocumentLang();
  const headerEl = document.getElementById('site-header');
  const footerEl = document.getElementById('site-footer');
  const session = await getSession();

  const paint = () => {
    if (headerEl) {
      headerEl.innerHTML = renderHeader(session, opts);
      headerEl.querySelectorAll('[data-lang]').forEach((btn) => {
        btn.addEventListener('click', () => {
          setLang(btn.dataset.lang);
        });
      });
      const toggle = headerEl.querySelector('#ubma-mobile-toggle');
      const mobileNav = headerEl.querySelector('#ubma-mobile-nav');
      if (toggle && mobileNav) {
        toggle.addEventListener('click', () => {
          const open = mobileNav.classList.toggle('open');
          toggle.setAttribute('aria-expanded', String(open));
        });
      }
      const logoutBtn = headerEl.querySelector('#ubma-logout-btn');
      if (logoutBtn) {
        logoutBtn.addEventListener('click', async () => {
          await api('/api/auth/logout', { method: 'POST', body: {} }).catch(() => {});
          clearSessionCache();
          window.location.href = '/login.html';
        });
      }
    }
    if (footerEl) {
      footerEl.innerHTML = renderFooter();
    }
  };

  paint();
  translateStaticDom();
  if (!window.__ubmaShellLangBound) {
    window.__ubmaShellLangBound = true;
    window.addEventListener('ubma:langchange', () => {
      paint();
      translateStaticDom();
    });
  }

  // N-03 (Bonus) : sondage court temps réel pour les notifications in-app
  if (session?.user && !window.__ubmaNotifPoll) {
    let lastUnread = Number(session.user.unread || 0);
    window.__ubmaNotifPoll = setInterval(async () => {
      if (document.hidden) return;
      try {
        const res = await api('/api/notifications?unread_only=1');
        const nextUnread = Number(res.unread ?? res.notifications?.length ?? 0);
        if (nextUnread !== lastUnread) {
          session.user.unread = nextUnread;
          const badge = document.querySelector('.notif-badge');
          if (badge) {
            badge.textContent = String(nextUnread);
            badge.classList.toggle('hidden', nextUnread <= 0);
          } else {
            paint();
          }
          if (nextUnread > lastUnread) {
            toast(`${nextUnread - lastUnread} nouvelle(s) notification(s)`, 'info');
          }
          lastUnread = nextUnread;
        }
      } catch {}
    }, 15000);
  }
  return session;
}
