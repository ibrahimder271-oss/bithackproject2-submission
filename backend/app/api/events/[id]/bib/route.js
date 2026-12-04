import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { archiveToBib } from '@/lib/postevent';

/** PO-02 — Archivage des actes dans BIB (API simulée) */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  return json(await archiveToBib(event, user, clientIp(request)));
});
