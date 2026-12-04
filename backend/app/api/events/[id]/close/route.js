import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { closeEvent } from '@/lib/postevent';
import { config } from '@/lib/config';

/** Clôture de l'événement → attestations délivrées aux participants pointés présents (W3 étape 4) */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  return json(await closeEvent(event, user, { demo: config().demoMode }, clientIp(request)));
});
