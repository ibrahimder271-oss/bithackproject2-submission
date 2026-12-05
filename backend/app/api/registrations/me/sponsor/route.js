import { route, json, readJson, clientIp } from '@/lib/http';
import { registrationSchema } from '@/lib/validation';
import { createSponsoredRegistration, requireRegistrationByToken } from '@/lib/registrations';
import { enforce, MIN } from '@/lib/rateLimit';

/** Enregistre un tiers NON encore inscrit pour permettre son paiement depuis ce dossier */
export const POST = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  enforce([{ key: `sponsor:${reg.id}`, limit: 20, windowMs: 60 * MIN }]);
  const data = registrationSchema.parse(await readJson(request, 4096));
  const created = await createSponsoredRegistration(reg, data, clientIp(request));
  return json(created, { status: 201 });
});
