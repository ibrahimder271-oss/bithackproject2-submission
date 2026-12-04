import { route, json, clientIp } from '@/lib/http';
import { checkInOnline, requireRegistrationByToken } from '@/lib/registrations';

/** IN-04 / RG-16 — Connexion au lien personnel en ligne (vaut pointage de présence) */
export const POST = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  return json(await checkInOnline(reg, clientIp(request)));
});
