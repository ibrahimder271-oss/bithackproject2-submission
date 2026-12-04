import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { sendToAsjp } from '@/lib/postevent';

/** PO-03 — Transmission des actes à ASJP / CERIST (API simulée) */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  return json(await sendToAsjp(event, user, clientIp(request)));
});
