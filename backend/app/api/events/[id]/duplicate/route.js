import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { duplicateEvent } from '@/lib/events';

/** EV-09 (Bonus) — Édition récurrente : dupliquer une manifestation en nouveau brouillon */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  return json(await duplicateEvent(event, user, clientIp(request)), { status: 201 });
});
