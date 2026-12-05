import { route, json, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { eventStats } from '@/lib/events';
import { draftEventValidationBrief } from '@/lib/ai';

export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['validateN2', 'validateN3', 'aiTriage', 'manage']);
  const stats = await eventStats(event.id);
  return json(draftEventValidationBrief(event, stats));
});
