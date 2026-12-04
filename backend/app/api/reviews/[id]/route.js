import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { reviewDetail, submitReview } from '@/lib/submissions';

export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return json(await reviewDetail(user, intParam(id)));
});

/** CO-05 — Notation pondérée ; la note globale est calculée par le serveur */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  return json(await submitReview(user, intParam(id), await readJson(request, 30000), clientIp(request)));
});
