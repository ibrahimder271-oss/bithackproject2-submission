/**
 * Client HTTP et formatage partagés — Université Badji Mokhtar Annaba.
 */
import { getLang } from './i18n.js';

export class ApiError extends Error {
  constructor(status, message, details = [], data = null) {
    super(message || `Erreur (${status})`);
    this.status = status;
    this.details = Array.isArray(details) ? details : [];
    this.data = data;
  }
}

export async function api(path, { method = 'GET', body, headers = {} } = {}) {
  const opts = {
    method,
    credentials: 'same-origin',
    headers: { ...headers },
  };
  if (body instanceof FormData) {
    opts.body = body;
  } else if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(path, opts);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json().catch(() => null) : await res.text().catch(() => '');
  if (!res.ok) {
    const msg = (data && typeof data === 'object' && data.error) ? data.error : `Erreur (${res.status})`;
    const details = (data && typeof data === 'object' && data.details) ? data.details : [];
    throw new ApiError(res.status, msg, details, data);
  }
  return data;
}

export function regApi(path, token, opts = {}) {
  return api(path, {
    ...opts,
    headers: {
      ...(opts.headers || {}),
      'X-Registration-Token': token,
    },
  });
}

const LOCALES = { fr: 'fr-FR', en: 'en-GB', ar: 'ar-DZ' };

export function formatMoney(amount) {
  const n = Number(amount || 0);
  const loc = LOCALES[getLang()] || 'fr-FR';
  return `${n.toLocaleString(loc, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/\u202f|\u00a0/g, ' ')} DZD`;
}

export function formatDate(d) {
  if (!d) return '—';
  const str = String(d).slice(0, 10);
  const parts = str.split('-');
  if (parts.length !== 3) return str;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function formatDateRange(start, end) {
  if (!start) return '—';
  if (!end || start === end) return formatDate(start);
  return `${formatDate(start)} → ${formatDate(end)}`;
}

export function formatDateTime(s) {
  if (!s) return '—';
  const normalized = String(s).includes('T') ? String(s) : String(s).replace(' ', 'T');
  const iso = normalized.endsWith('Z') ? normalized : `${normalized}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(s);
  const loc = LOCALES[getLang()] || 'fr-FR';
  return d.toLocaleString(loc, { timeZone: 'Africa/Algiers', dateStyle: 'short', timeStyle: 'short' }).replace(/\u202f|\u00a0/g, ' ');
}

export function toLocalDateTimeInput(sqlDt) {
  if (!sqlDt) return '';
  return String(sqlDt).replace(' ', 'T').slice(0, 16);
}

export function fromLocalDateTimeInput(val) {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
