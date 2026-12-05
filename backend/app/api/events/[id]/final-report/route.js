import { route, json, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { generateFinalReport } from '@/lib/postevent';

export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  return json(await generateFinalReport(event, user, clientIp(request)));
});
