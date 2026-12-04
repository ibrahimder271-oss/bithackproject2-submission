import { route, json, readJson, clientIp } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { eventDraftSchema } from '@/lib/validation';
import { canCreateEvent, visibleEvents } from '@/lib/rbac';
import { forbidden } from '@/lib/errors';
import { saveEvent } from '@/lib/events';

/** Liste des événements visibles selon le rôle (matrice RBAC) */
export const GET = route(async () => {
  const user = await requireUser();
  return json({ events: await visibleEvents(user) });
});

/** EV-01 — Création d'une proposition (brouillon) : A2 ou N4 uniquement */
export const POST = route(async (request) => {
  const user = await requireUser();
  if (!canCreateEvent(user)) throw forbidden('Seuls les enseignants (A2) et directeurs de laboratoire (N4) peuvent proposer un événement.');
  const data = eventDraftSchema.parse(await readJson(request));
  const result = await saveEvent(user, null, data, null, clientIp(request));
  return json(result, { status: 201 });
});
