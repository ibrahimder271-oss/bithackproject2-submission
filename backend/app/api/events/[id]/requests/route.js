import { route, json, readJson, clientIp, intParam, notFound } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { participantRequestSchema } from '@/lib/validation';
import { loadEvent, requireEventAccess } from '@/lib/rbac';
import { listEventRequests, submitParticipantRequest } from '@/lib/requests';
import { enforce, MIN } from '@/lib/rateLimit';

export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), ['requestsRead', 'requestsTriage', 'aiTriage', 'manage', 'batchValidateN2', 'batchValidateN3']);
  const data = await listEventRequests(event.id);
  return json({ ...data, access });
});

export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  enforce([{ key: `req_post:${user.id}`, limit: 20, windowMs: 60 * MIN }]);
  const event = await loadEvent(intParam(id));
  if (!event || !['validated', 'closed'].includes(event.status)) throw notFound('Événement introuvable.');
  const data = participantRequestSchema.parse(await readJson(request, 8192));
  const res = await submitParticipantRequest(event, data, { user }, clientIp(request));
  return json(res, { status: 201 });
});
