import { createHash, randomBytes } from 'node:crypto';

/** Jetons et codes aléatoires (sans dépendance à Next.js) */

export function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

/** Jeton aléatoire URL-safe (invitations, accès participant) */
export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

/** Code alphanumérique non ambigu (QR, références) */
export function randomCode(length = 20) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(length);
  let out = '';
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}
