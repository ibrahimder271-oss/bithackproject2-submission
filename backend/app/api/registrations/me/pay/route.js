import { route, json, readJson, clientIp } from '@/lib/http';
import { payInitSchema } from '@/lib/validation';
import { initPayment, requireRegistrationByToken } from '@/lib/registrations';
import { enforce, MIN } from '@/lib/rateLimit';

/** IN-02 — Lancer (ou relancer) un paiement : même inscription, nouvelle tentative, aucun doublon */
export const POST = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  enforce([{ key: `pay:${reg.id}`, limit: 10, windowMs: 15 * MIN }]);
  const { gateway, target_registration_ids } = payInitSchema.parse(await readJson(request, 4096));
  return json(await initPayment(reg, gateway, clientIp(request), target_registration_ids), { status: 201 });
});
