import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { storeCoverUpload } from '@/lib/storage';
import { exec } from '@/lib/db';
import { audit } from '@/lib/audit';
import { invalidatePublic } from '@/lib/cache';

/** EV-01 / EV-07 — Téléverser une image de couverture pour la manifestation (PNG/JPG/WEBP, 3 Mo max) */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  const form = await request.formData();
  const coverUrl = await storeCoverUpload(form.get('file'));
  await exec('UPDATE events SET cover_image = ? WHERE id = ?', [coverUrl, event.id]);
  await audit({
    eventId: event.id, actorId: user.id, action: 'event.cover_updated', targetType: 'event', targetId: event.id,
    details: { cover_image: coverUrl }, ip: clientIp(request),
  });
  invalidatePublic();
  return json({ cover_image: coverUrl });
});
