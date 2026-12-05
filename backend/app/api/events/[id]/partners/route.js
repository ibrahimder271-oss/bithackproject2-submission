import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { partnerSchema } from '@/lib/validation';
import { exec, query } from '@/lib/db';
import { audit } from '@/lib/audit';
import { invalidatePublic } from '@/lib/cache';

/** Co-organisateurs et sponsors (Bonus M1/M7) */
export const GET = route(async (_request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'read');
  const partners = await query('SELECT * FROM event_partners WHERE event_id = ? ORDER BY kind, id', [event.id]);
  return json({ partners });
});

export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  const data = partnerSchema.parse(await readJson(request, 4096));
  const res = await exec(
    `INSERT INTO event_partners (event_id, name, kind, logo_url, website, contribution_amount)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [event.id, data.name, data.kind, data.logo_url || null, data.website || null, data.contribution_amount || 0],
  );
  await audit({
    eventId: event.id, actorId: user.id, action: 'event.partner_added',
    targetType: 'event', targetId: event.id, details: { name: data.name, kind: data.kind }, ip: clientIp(request),
  });
  invalidatePublic();
  return json({ id: res.insertId }, { status: 201 });
});
