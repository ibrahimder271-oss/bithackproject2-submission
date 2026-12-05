import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { eventStatusChangeSchema } from '@/lib/validation';
import { changeEventStatus } from '@/lib/events';

/** EV-10 (Bonus) — Annuler ou reporter une manifestation avec notification unique */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  const data = eventStatusChangeSchema.parse(await readJson(request, 4096));
  return json(await changeEventStatus(event, user, data, clientIp(request)));
});
