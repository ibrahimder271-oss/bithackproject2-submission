import { route, json, readJson, clientIp, forbidden } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { checkinSchema } from '@/lib/validation';
import { eventAccess, loadEvent } from '@/lib/rbac';
import { checkIn } from '@/lib/registrations';
import { enforce, MIN } from '@/lib/rateLimit';

/** IN-04 / IN-06 — Scan du QR Code du badge par l'ATS : confirme inscription + paiement et pointe la présence */
export const POST = route(async (request) => {
  const user = await requireUser();
  enforce([{ key: `checkin:${user.id}`, limit: 240, windowMs: MIN }]);
  const { code } = checkinSchema.parse(await readJson(request, 512));
  const result = await checkIn(code, user, async (eventId) => {
    const access = await eventAccess(user, await loadEvent(eventId));
    if (!access.logistics) throw forbidden("Vous n'êtes pas habilité au contrôle des badges de cet événement.");
  }, clientIp(request));
  return json(result);
});
