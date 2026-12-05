import { Buffer } from 'node:buffer';
import { timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { unauthorized } from './errors.js';

export function requireMockKey(request) {
  const given = Buffer.from(String(request.headers.get('x-api-key') || ''));
  const expected = Buffer.from(config().mockApiKey);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw unauthorized('Clé d’API invalide.');
}
