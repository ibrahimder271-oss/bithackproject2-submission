import { route, json, clientIp, intParam, notFound } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { exec, one } from '@/lib/db';
import { audit } from '@/lib/audit';
import { invalidatePublic } from '@/lib/cache';

export const DELETE = route(async (request, ctx) => {
  const user = await requireUser();
  const { id, speakerId } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'chair']);
  const sp = await one('SELECT * FROM invited_speakers WHERE id = ? AND event_id = ?', [intParam(speakerId, 'speakerId'), event.id]);
  if (!sp) throw notFound('Conférencier invité introuvable.');
  await exec('DELETE FROM invited_speakers WHERE id = ?', [sp.id]);
  if (sp.registration_id) await exec('DELETE FROM registrations WHERE id = ? AND category = \'speaker\'', [sp.registration_id]);
  await audit({ eventId: event.id, actorId: user.id, action: 'event.speaker_removed', targetType: 'event', targetId: event.id, details: { name: sp.full_name }, ip: clientIp(request) });
  invalidatePublic();
  return json({ deleted: true });
});
