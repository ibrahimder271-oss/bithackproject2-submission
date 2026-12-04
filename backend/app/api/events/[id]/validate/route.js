import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireRole } from '@/lib/auth';
import { validationSchema } from '@/lib/validation';
import { requireEventAccess } from '@/lib/rbac';
import { validateEvent } from '@/lib/events';

/** EV-02 / W1 — Validation hiérarchique (N1/N4 → N2 [→ N3]) */
export const POST = route(async (request, ctx) => {
  const user = await requireRole('N1', 'N4', 'N2', 'N3');
  const { id } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), ['validateN1', 'validateN2', 'validateN3']);
  const data = validationSchema.parse(await readJson(request, 20000));
  return json(await validateEvent(user, event, access, data, clientIp(request)));
});
