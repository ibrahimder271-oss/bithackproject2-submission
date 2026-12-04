import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { generateProceedings } from '@/lib/postevent';

/** PO-01 — Génération du livre d'actes (PDF avec sommaire) */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  return json(await generateProceedings(event, user, clientIp(request)));
});
