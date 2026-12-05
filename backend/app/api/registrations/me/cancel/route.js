import { route, json, clientIp } from '@/lib/http';
import { cancelRegistration, requireRegistrationByToken } from '@/lib/registrations';

/** IN-05 (Bonus) — Annulation d'inscription et promotion automatique du premier en liste d'attente */
export const POST = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  return json(await cancelRegistration(reg, clientIp(request)));
});
