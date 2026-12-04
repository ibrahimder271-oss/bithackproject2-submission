import { HttpError } from './errors.js';

/**
 * Limiteur de débit à fenêtre glissante, en mémoire du processus Node.
 * Suffisant pour une instance unique (démo / petit déploiement). Pour plusieurs
 * instances, remplacer le Map par Redis (même interface).
 */
const buckets = globalThis.__r6RateBuckets || (globalThis.__r6RateBuckets = new Map());

function sweep(now) {
  if (buckets.size < 5000) return;
  for (const [key, hits] of buckets) {
    if (!hits.length || hits[hits.length - 1] < now - 24 * 3600 * 1000) buckets.delete(key);
  }
}

/** Renvoie { ok, retryAfter } et enregistre le hit si autorisé */
export function hit(key, limit, windowMs) {
  const now = Date.now();
  sweep(now);
  const hits = (buckets.get(key) || []).filter((t) => t > now - windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { ok: false, retryAfter: Math.ceil((hits[0] + windowMs - now) / 1000) };
  }
  hits.push(now);
  buckets.set(key, hits);
  return { ok: true, retryAfter: 0 };
}

/** Lève une 429 si l'une des règles est dépassée. rules = [{ key, limit, windowMs }] */
export function enforce(rules) {
  for (const r of rules) {
    const res = hit(r.key, r.limit, r.windowMs);
    if (!res.ok) {
      const err = new HttpError(429, `Trop de tentatives. Réessayez dans ${res.retryAfter} s.`);
      err.retryAfter = res.retryAfter;
      throw err;
    }
  }
}

/** Vérifie sans enregistrer (pour ne compter que les échecs, ex. connexion) */
export function check(rules) {
  const now = Date.now();
  for (const r of rules) {
    const hits = (buckets.get(r.key) || []).filter((t) => t > now - r.windowMs);
    if (hits.length >= r.limit) {
      const retry = Math.ceil((hits[0] + r.windowMs - now) / 1000);
      throw new HttpError(429, `Trop de tentatives. Réessayez dans ${retry} s.`);
    }
  }
}

/** Enregistre un échec pour chaque règle */
export function record(rules) {
  const now = Date.now();
  for (const r of rules) {
    const hits = (buckets.get(r.key) || []).filter((t) => t > now - r.windowMs);
    hits.push(now);
    buckets.set(r.key, hits);
  }
}

export function resetKey(key) {
  buckets.delete(key);
}

export const MIN = 60 * 1000;
