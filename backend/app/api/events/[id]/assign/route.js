import { route, json, clientIp, intParam, conflict, readJson } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { assignApproveSchema } from '@/lib/validation';
import { getAssignmentRecommendations, runAssignment } from '@/lib/review';
import { exec, nowSql } from '@/lib/db';
import { audit } from '@/lib/audit';
import { config } from '@/lib/config';
import { invalidatePublic } from '@/lib/cache';

/**
 * GET — Prévisualisation des recommandations d'affectation (par domaine/spécialité, sans modifier la base).
 * L'organisateur / superviseur a le dernier mot avant validation.
 */
export const GET = route(async (_request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'chair']);
  return json(await getAssignmentRecommendations(event.id));
});

/**
 * POST — Approbation et exécution finale de l'affectation par l'organisateur / superviseur.
 * Accepte { approved_assignments } (choix validés/ajustés par le superviseur) ou { close_now }.
 */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'chair']);
  if (event.status !== 'validated') throw conflict("L'événement n'est pas validé.");
  const body = assignApproveSchema.parse(await readJson(request, 65536));
  const now = nowSql();
  if (event.cfp_deadline > now) {
    if (!(body.close_now && config().demoMode)) throw conflict("L'appel à communications n'est pas encore clos.");
    await exec('UPDATE events SET cfp_deadline = ? WHERE id = ?', [now, event.id]);
    await audit({ eventId: event.id, actorId: user.id, action: 'event.cfp_closed_early', targetType: 'event', targetId: event.id, details: 'Mode démo', ip: clientIp(request) });
    invalidatePublic();
  }
  return json(await runAssignment(event.id, user.id, clientIp(request), body.approved_assignments || null));
});
