import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';

import { HttpError, badRequest, unauthorized, forbidden, notFound, conflict } from './errors.js';

export { HttpError, badRequest, unauthorized, forbidden, notFound, conflict };

export function json(data, init = {}) {
  return NextResponse.json(data, init);
}

/**
 * Enveloppe chaque route handler :
 *  - erreurs métier (HttpError) → message contrôlé ;
 *  - erreurs de validation zod → 400 avec la liste des champs invalides ;
 *  - toute autre erreur → 500 générique + identifiant de corrélation ; la pile n'est
 *    JAMAIS renvoyée au client, uniquement journalisée côté serveur.
 */
export function route(handler) {
  return async (request, context) => {
    try {
      return await handler(request, context);
    } catch (err) {
      if (err instanceof HttpError) {
        const body = { error: err.message };
        if (err.details) body.details = err.details;
        return NextResponse.json(body, { status: err.status });
      }
      if (err instanceof ZodError) {
        return NextResponse.json(
          {
            error: 'Données invalides.',
            details: err.issues.map((i) => ({ field: i.path.join('.'), message: i.message })),
          },
          { status: 400 },
        );
      }
      if (err?.code === 'ER_DUP_ENTRY') {
        return NextResponse.json({ error: 'Cet enregistrement existe déjà.' }, { status: 409 });
      }
      if (err?.code === 'ER_ROW_IS_REFERENCED_2' || err?.code === 'ER_ROW_IS_REFERENCED') {
        return NextResponse.json({ error: 'Élément encore utilisé : suppression impossible.' }, { status: 409 });
      }
      const requestId = randomUUID();
      console.error(`[${new Date().toISOString()}] [${requestId}] ${request.method} ${request.nextUrl?.pathname}`, err);
      return NextResponse.json({ error: 'Erreur interne du serveur.', requestId }, { status: 500 });
    }
  };
}

/** Lit un corps JSON en limitant sa taille (100 Ko par défaut) */
export async function readJson(request, maxBytes = 100 * 1024) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > maxBytes) throw new HttpError(413, 'Corps de requête trop volumineux.');
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'Corps de requête trop volumineux.');
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest('JSON invalide.');
  }
}

/**
 * IP du client. Next.js renseigne X-Forwarded-For avec l'adresse du socket s'il est absent.
 * En production (TRUST_PROXY=true), le reverse proxy DOIT écraser cet en-tête
 * (nginx : proxy_set_header X-Forwarded-For $remote_addr;) : on prend alors la 1re valeur.
 * Sans proxy de confiance, on prend la dernière valeur (best effort) : le limiteur
 * combine de toute façon IP + identifiant + verrouillage du compte en base.
 */
export function clientIp(request) {
  const xff = request.headers.get('x-forwarded-for') || '';
  const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
  const ip = config().trustProxy ? parts[0] : parts[parts.length - 1];
  return (ip || '0.0.0.0').slice(0, 45);
}

/** Paramètre de route numérique strict */
export function intParam(value, name = 'id') {
  if (!/^\d{1,10}$/.test(String(value))) throw badRequest(`Paramètre ${name} invalide.`);
  return Number(value);
}
