import { route, json, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { remindLateReviewers } from '@/lib/review';

export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['chair', 'manage']);
  return json(await remindLateReviewers(event.id, { force: true, actorId: user.id }));
});
