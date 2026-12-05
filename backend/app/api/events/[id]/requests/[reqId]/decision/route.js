import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requestDecisionSchema } from '@/lib/validation';
import { requireEventAccess } from '@/lib/rbac';
import { decideSingleRequest } from '@/lib/requests';

export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id, reqId } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['requestsTriage', 'manage']);
  const data = requestDecisionSchema.parse(await readJson(request, 4096));
  return json(await decideSingleRequest(event, intParam(reqId), user, data, clientIp(request)));
});
