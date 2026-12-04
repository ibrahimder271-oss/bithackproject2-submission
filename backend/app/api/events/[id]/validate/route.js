import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireRole } from '@/lib/auth';
import { validationSchema } from '@/lib/validation';
import { requireEventAccess } from '@/lib/rbac';
import { validateEvent } from '@/lib/events';

/** EV-02 — Avis motivé N2 (faculté) puis validation N3 (rectorat) */
export const POST = route(async (request, ctx) => {
  const user = await requireRole('N2', 'N3');
  const { id } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), ['validateN2', 'validateN3']);
  const data = validationSchema.parse(await readJson(request, 20000));
  return json(await validateEvent(user, event, access, data, clientIp(request)));
});
