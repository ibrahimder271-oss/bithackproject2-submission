import { NextResponse } from 'next/server';

/**
 * Middleware global (Edge) :
 *  1. Redirection HTTPS obligatoire en production (derrière un reverse proxy TLS).
 *  2. CORS restreint aux origines déclarées (ALLOWED_ORIGINS + APP_URL).
 *  3. Protection CSRF : toute requête API qui modifie l'état doit venir d'une origine autorisée
 *     (en complément du cookie de session SameSite=Strict).
 * Les appels serveur-à-serveur (webhook de paiement, mocks, cron) sont authentifiés
 * par signature HMAC / clé d'API et n'ont pas d'en-tête Origin.
 */

const SERVER_TO_SERVER = [/^\/api\/payments\/webhook$/, /^\/api\/mock\//, /^\/api\/cron\//];
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function allowedOrigins() {
  const list = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean);
  if (process.env.APP_URL) list.push(process.env.APP_URL.replace(/\/$/, ''));
  return new Set(list);
}

function corsHeaders(origin) {
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Registration-Token',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

export function middleware(request) {
  const url = request.nextUrl;

  // 1) HTTPS obligatoire en production
  if (process.env.NODE_ENV === 'production') {
    const proto = request.headers.get('x-forwarded-proto') || url.protocol.replace(':', '');
    const host = request.headers.get('host') || '';
    const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
    if (proto === 'http' && !isLocal) {
      const httpsUrl = new URL(url.toString());
      httpsUrl.protocol = 'https:';
      return NextResponse.redirect(httpsUrl, 308);
    }
  }

  if (!url.pathname.startsWith('/api/')) return NextResponse.next();

  const origin = request.headers.get('origin');
  const origins = allowedOrigins();
  const isS2S = SERVER_TO_SERVER.some((re) => re.test(url.pathname));
  const originAllowed = origin ? origins.has(origin.replace(/\/$/, '')) : false;

  // 2) Pré-vol CORS
  if (request.method === 'OPTIONS') {
    if (!originAllowed) return new NextResponse(null, { status: 403 });
    return new NextResponse(null, { status: 204, headers: corsHeaders(origin) });
  }

  // 3) CSRF / CORS : une origine étrangère ne peut jamais modifier l'état
  if (!SAFE_METHODS.has(request.method) && !isS2S) {
    if (!origin) {
      // Les navigateurs envoient toujours Origin sur POST/PUT/DELETE ; à défaut on vérifie Referer
      const referer = request.headers.get('referer');
      let refOrigin = null;
      try { refOrigin = referer ? new URL(referer).origin : null; } catch { refOrigin = null; }
      if (!refOrigin || !origins.has(refOrigin)) {
        return NextResponse.json({ error: 'Origine de la requête non autorisée.' }, { status: 403 });
      }
    } else if (!originAllowed) {
      return NextResponse.json({ error: 'Origine de la requête non autorisée.' }, { status: 403 });
    }
  }

  const response = NextResponse.next();
  if (originAllowed) {
    for (const [k, v] of Object.entries(corsHeaders(origin))) response.headers.set(k, v);
  }
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
