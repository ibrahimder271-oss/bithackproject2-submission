import { route, json, readJson, intParam, conflict } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { enforceAuthorRegistrations } from '@/lib/review';
import { config } from '@/lib/config';

/** PR-03 / RG-08 — Vérification / retrait automatique des communications acceptées sans auteur inscrit et payé */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'chair']);
  if (event.status !== 'validated') throw conflict("L'événement doit être validé.");
  const body = await readJson(request, 1024);
  const force = Boolean(body.force && config().demoMode);
  return json(await enforceAuthorRegistrations(event.id, { force, actorId: user.id }));
});
