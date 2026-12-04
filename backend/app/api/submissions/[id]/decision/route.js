import { route, json, readJson, clientIp, intParam, notFound, forbidden } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { decisionSchema } from '@/lib/validation';
import { canDecide, eventAccess, loadEvent } from '@/lib/rbac';
import { one } from '@/lib/db';
import { decide } from '@/lib/review';

/** CO-07 / RG-07 — Décision (accepté oral/poster, refusé, révision mineure) par le président */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const sub = await one('SELECT id, event_id FROM submissions WHERE id = ?', [intParam(id)]);
  if (!sub) throw notFound('Soumission introuvable.');
  const access = await eventAccess(user, await loadEvent(sub.event_id));
  if (!access.read) throw notFound('Soumission introuvable.');
  if (!canDecide(access)) throw forbidden('Seul le président du comité (ou l’organisateur) décide.');
  const data = decisionSchema.parse(await readJson(request, 8192));
  return json(await decide(sub.id, data.decision, data.comment, user, clientIp(request), data.accepted_format));
});
