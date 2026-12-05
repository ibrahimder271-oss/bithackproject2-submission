import { route, json, readJson, clientIp } from '@/lib/http';
import { participantRequestSchema } from '@/lib/validation';
import { loadEvent } from '@/lib/rbac';
import { requireRegistrationByToken } from '@/lib/registrations';
import { listRegistrationRequests, submitParticipantRequest } from '@/lib/requests';
import { enforce, MIN } from '@/lib/rateLimit';

export const GET = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  return json({ requests: await listRegistrationRequests(reg.id) });
});

/** Dépôt d'une demande par un participant inscrit (avec ou sans compte universitaire) */
export const POST = route(async (request) => {
  const reg = await requireRegistrationByToken(request);
  enforce([{ key: `reg_req:${reg.id}`, limit: 15, windowMs: 60 * MIN }]);
  const event = await loadEvent(reg.event_id);
  const data = participantRequestSchema.parse(await readJson(request, 8192));
  const res = await submitParticipantRequest(event, data, { reg }, clientIp(request));
  return json(res, { status: 201 });
});
