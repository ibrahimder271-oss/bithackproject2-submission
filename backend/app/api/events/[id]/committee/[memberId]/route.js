import { route, json, clientIp, intParam, notFound, conflict } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { exec, one } from '@/lib/db';
import { audit } from '@/lib/audit';
import { invalidatePublic } from '@/lib/cache';

export const DELETE = route(async (request, ctx) => {
  const user = await requireUser();
  const { id, memberId } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  const member = await one('SELECT * FROM committee_members WHERE id = ? AND event_id = ?', [intParam(memberId, 'memberId'), event.id]);
  if (!member) throw notFound('Membre introuvable.');
  const used = await one(
    `SELECT COUNT(*) AS n FROM review_assignments ra JOIN submissions s ON s.id = ra.submission_id
      WHERE ra.reviewer_id = ? AND s.event_id = ?`, [member.user_id, event.id],
  );
  if (Number(used.n) > 0) throw conflict('Ce membre a déjà des évaluations assignées.');
  await exec('DELETE FROM committee_members WHERE id = ?', [member.id]);
  await audit({ eventId: event.id, actorId: user.id, action: 'committee.removed', targetType: 'event', targetId: event.id, details: { member: member.user_id }, ip: clientIp(request) });
  invalidatePublic();
  return json({ ok: true });
});
