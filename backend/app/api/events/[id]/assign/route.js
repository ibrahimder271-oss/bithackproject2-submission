import { route, json, clientIp, intParam, conflict, readJson } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { runAssignment } from '@/lib/review';
import { exec, nowSql } from '@/lib/db';
import { audit } from '@/lib/audit';
import { config } from '@/lib/config';
import { invalidatePublic } from '@/lib/cache';

/**
 * W2 étape 2 — Clôture de l'appel et assignation automatique.
 * Normalement déclenchée par le cron à la date limite ; ce point d'entrée permet au
 * président/organisateur de la lancer (ou de la compléter). En DEMO_MODE, { close_now: true }
 * avance la date limite à maintenant pour la démonstration.
 */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['chair', 'manage']);
  if (event.status !== 'validated') throw conflict("L'événement n'est pas validé.");
  const body = await readJson(request, 1024);
  const now = nowSql();
  if (event.cfp_deadline > now) {
    if (!(body.close_now && config().demoMode)) throw conflict("L'appel à communications n'est pas encore clos.");
    await exec('UPDATE events SET cfp_deadline = ? WHERE id = ?', [now, event.id]);
    await audit({ eventId: event.id, actorId: user.id, action: 'event.cfp_closed_early', targetType: 'event', targetId: event.id, details: 'Mode démo', ip: clientIp(request) });
    invalidatePublic();
  }
  return json(await runAssignment(event.id, user.id, clientIp(request)));
});
