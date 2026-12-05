import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { coiSchema } from '@/lib/validation';
import { declareCoi } from '@/lib/review';

export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const data = coiSchema.parse(await readJson(request, 2048));
  return json(await declareCoi(user, intParam(id), data.reason, clientIp(request)));
});
