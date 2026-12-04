import { route, json, HttpError } from '@/lib/http';
import { handleWebhook } from '@/lib/registrations';

/**
 * Webhook de confirmation de la passerelle (SATIM / CIB / Dahabia simulée).
 * Authentifié par signature HMAC-SHA256 (en-tête X-Gateway-Signature) et IDEMPOTENT.
 */
export const POST = route(async (request) => {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 16384) throw new HttpError(413, 'Payload trop volumineux.');
  const raw = await request.text();
  if (raw.length > 16384) throw new HttpError(413, 'Payload trop volumineux.');
  const result = await handleWebhook(raw, request.headers.get('x-gateway-signature'));
  return json({ received: true, ...result });
});
