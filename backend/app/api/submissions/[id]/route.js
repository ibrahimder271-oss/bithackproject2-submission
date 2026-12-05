import { route, json, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { submissionDetail } from '@/lib/submissions';

export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return json(await submissionDetail(user, intParam(id)));
});
