import { route, json, readJson, badRequest, clientIp } from '@/lib/http';
import { gatewayAttempt, gatewayConfirm } from '@/lib/registrations';
import { enforce, MIN } from '@/lib/rateLimit';

/**
 * MOCK de la passerelle de paiement. GET : écran de paiement ; POST : issue choisie
 * (success | failure | timeout). Aucune donnée de carte n'est transmise au serveur.
 */
export const GET = route(async (request, ctx) => {
  const { ref } = await ctx.params;
  const a = await gatewayAttempt(ref);
  return json({ transaction_ref: a.transaction_ref, gateway: a.gateway, amount: a.amount, currency: 'DZD', status: a.status, merchant: 'Université Badji Mokhtar - Annaba', label: a.event_title, return_slug: a.event_slug });
});

export const POST = route(async (request, ctx) => {
  enforce([{ key: `gw:${clientIp(request)}`, limit: 30, windowMs: MIN }]);
  const { ref } = await ctx.params;
  const body = await readJson(request, 512);
  if (!['success', 'failure', 'timeout'].includes(body.outcome)) throw badRequest('Issue invalide.');
  return json(await gatewayConfirm(ref, body.outcome));
});
