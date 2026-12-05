import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { exec } from '@/lib/db';
import { audit } from '@/lib/audit';
import { invalidatePublic } from '@/lib/cache';

export const DELETE = route(async (request, ctx) => {
  const user = await requireUser();
  const { id, partnerId } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  await exec('DELETE FROM event_partners WHERE id = ? AND event_id = ?', [intParam(partnerId), event.id]);
  await audit({ eventId: event.id, actorId: user.id, action: 'event.partner_removed', targetType: 'event', targetId: event.id, ip: clientIp(request) });
  invalidatePublic();
  return json({ removed: true });
});
