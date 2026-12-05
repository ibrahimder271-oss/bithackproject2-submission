/**
 * Utilitaires DOM, échappement XSS, toasts et composants visuels réutilisables.
 */
import { formatDateTime } from './api.js';
import { t, tl } from './i18n.js';
import { icon } from './icons.js';

export function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export const qs = (sel, root = document) => root.querySelector(sel);
export const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

let toastRegion = null;
export function toast(message, tone = 'info', duration = 4200) {
  if (!toastRegion) {
    toastRegion = document.createElement('div');
    toastRegion.className = 'toast-region';
    toastRegion.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastRegion);
  }
  const el = document.createElement('div');
  el.className = `toast ${tone}`;
  el.textContent = message;
  toastRegion.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, duration);
}

export function eventStatusChip(status) {
  const tone = status === 'validated' ? 'ok'
    : status === 'closed' ? 'info'
    : ['returned', 'cancelled'].includes(status) ? 'danger'
    : ['submitted', 'n1_approved', 'n2_approved', 'postponed'].includes(status) ? 'warn'
    : '';
  return `<span class="chip ${tone}">${esc(tl('eventStatus', status))}</span>`;
}

export function submissionStatusChip(status) {
  const tone = status === 'accepted' ? 'ok'
    : ['rejected', 'withdrawn'].includes(status) ? 'danger'
    : status === 'minor_revision' ? 'warn'
    : ['under_review', 'reviewed', 'revised'].includes(status) ? 'info'
    : '';
  return `<span class="chip ${tone}">${esc(tl('subStatus', status))}</span>`;
}

export function cfpBadge(ev) {
  if (ev.status === 'cancelled') return { label: tl('eventStatus', 'cancelled'), tone: 'danger' };
  if (ev.status === 'postponed') return { label: tl('eventStatus', 'postponed'), tone: 'warn' };
  if (ev.status === 'closed') return { label: tl('cfp', 'finished'), tone: 'info' };
  if (ev.cfp_state === 'open') return { label: tl('cfp', 'open'), tone: 'ok' };
  if (ev.cfp_state === 'upcoming') return { label: tl('cfp', 'upcoming'), tone: 'warn' };
  return { label: tl('cfp', 'closed'), tone: '' };
}

export function displayEventType(ev) {
  if (ev?.type === 'autre' && ev?.custom_type) return ev.custom_type;
  return tl('eventType', ev?.type);
}

export const EVENT_COVER_PRESETS = [
  { url: '/assets/events/ai-conf.jpg', label: 'IA & Données' },
  { url: '/assets/events/cyber-sec.jpg', label: 'Cybersécurité & Réseaux' },
  { url: '/assets/events/engineering-workshop.jpg', label: 'Atelier & Ingénierie' },
  { url: '/assets/events/science-research.jpg', label: 'Sciences & Amphithéâtre' },
];

export function eventCoverUrl(ev) {
  if (ev?.cover_image) return ev.cover_image;
  const hay = `${ev?.title || ''} ${ev?.title_en || ''} ${ev?.slug || ''}`.toLowerCase();
  if (/cyber|sécurit|securit|syst|rés|res|crypto/.test(hay)) return '/assets/events/cyber-sec.jpg';
  if (/\bia\b|\bai\b|intelligen|informati|data|taln|nlp/.test(hay)) return '/assets/events/ai-conf.jpg';
  if (/workshop|atelier|méca|meca|embarqu|robot|génie|genie|auto/.test(hay)) return '/assets/events/engineering-workshop.jpg';
  if (ev?.type === 'workshop' || ev?.type === 'journee_etude') return '/assets/events/engineering-workshop.jpg';
  return '/assets/events/science-research.jpg';
}

export function renderTimeline(steps = []) {
  if (!steps.length) return `<p class="muted small">${esc(t('none'))}</p>`;
  return `<ol class="timeline">${steps.map((s, idx) => {
    const cls = s.alert ? 'alert' : s.state || 'upcoming';
    const mark = s.alert ? '!' : s.state === 'done' ? icon('check', 'icon') : String(idx + 1);
    return `<li class="timeline-step ${esc(cls)}">
      <span class="timeline-dot">${mark}</span>
      <div>
        <div class="${s.state === 'upcoming' ? 'muted' : ''}"><strong>${esc(s.label)}</strong></div>
        ${s.at ? `<div class="mono muted">${esc(formatDateTime(s.at))}</div>` : ''}
      </div>
    </li>`;
  }).join('')}</ol>`;
}

export function formatErrorAlert(err) {
  if (!err) return '';
  const details = err.details?.length
    ? `<ul class="list-plain mt-1">${err.details.map((d) => `<li>• ${esc(d.message || d.field)}</li>`).join('')}</ul>`
    : '';
  return `<div class="alert danger" role="alert"><strong>${esc(err.message || 'Erreur')}</strong>${details}</div>`;
}

export function debounce(fn, ms = 600) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}
