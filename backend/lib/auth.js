import bcrypt from 'bcryptjs';
import { SignJWT, jwtVerify } from 'jose';
import { cookies } from 'next/headers';
import { config } from './config.js';
import { one } from './db.js';
import { unauthorized, forbidden } from './errors.js';

export const SESSION_COOKIE = 'r6_session';
const BCRYPT_COST = 12;

// Hash factice : on exécute toujours un bcrypt.compare pour ne pas révéler par le temps
// de réponse si un e-mail existe.
let dummyHash = null;

export async function hashPassword(plain) {
  return bcrypt.hash(plain, BCRYPT_COST);
}

export async function verifyPassword(plain, hash) {
  if (!hash) {
    if (!dummyHash) dummyHash = await bcrypt.hash('timing-equalizer', BCRYPT_COST);
    await bcrypt.compare(plain, dummyHash);
    return false;
  }
  return bcrypt.compare(plain, hash);
}

export { sha256, randomToken, randomCode } from './tokens.js';

function secretKey() {
  return new TextEncoder().encode(config().jwtSecret);
}

/** JWT courte durée (SESSION_TTL_MINUTES), signé HS256 */
export async function createSessionToken(user) {
  return new SignJWT({ tv: user.token_version })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user.id))
    .setIssuedAt()
    .setIssuer('pui-r6')
    .setAudience('pui-r6-web')
    .setExpirationTime(`${config().sessionTtlMinutes}m`)
    .sign(secretKey());
}

export async function setSessionCookie(token) {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,                 // inaccessible au JavaScript (anti-vol par XSS)
    secure: config().https,         // HTTPS uniquement (toujours le cas en production)
    sameSite: 'strict',             // jamais envoyé sur une requête inter-sites (anti-CSRF)
    path: '/',
    maxAge: config().sessionTtlMinutes * 60,
  });
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.set(SESSION_COOKIE, '', {
    httpOnly: true, secure: config().https, sameSite: 'strict', path: '/', maxAge: 0,
  });
}

/**
 * Utilisateur courant ou null. Le rôle est TOUJOURS relu en base (jamais pris dans le jeton),
 * et le jeton est invalidé si le compte est désactivé ou si token_version a changé.
 */
export async function currentUser() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  let payload;
  try {
    ({ payload } = await jwtVerify(token, secretKey(), {
      issuer: 'pui-r6', audience: 'pui-r6-web', algorithms: ['HS256'],
    }));
  } catch {
    return null;
  }
  const user = await one(
    `SELECT id, email, full_name, role, institution, entity_id, is_active, token_version
       FROM users WHERE id = ?`,
    [Number(payload.sub)],
  );
  if (!user || !user.is_active || user.token_version !== payload.tv) return null;
  return user;
}

export async function requireUser() {
  const user = await currentUser();
  if (!user) throw unauthorized();
  return user;
}

/** Contrôle de rôle global côté serveur */
export async function requireRole(...roles) {
  const user = await requireUser();
  if (!roles.includes(user.role)) throw forbidden();
  return user;
}

/** Politique de mot de passe (aussi appliquée par zod) */
export const PASSWORD_RULES =
  'Au moins 10 caractères, dont une majuscule, une minuscule, un chiffre et un caractère spécial.';
