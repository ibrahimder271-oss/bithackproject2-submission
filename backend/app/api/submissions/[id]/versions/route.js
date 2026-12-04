import { route, json, clientIp, intParam, HttpError } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { addVersion } from '@/lib/submissions';
import { config } from '@/lib/config';
import { enforce, MIN } from '@/lib/rateLimit';

/** CO-08 (version révisée) et PO-01 (version finale) */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  enforce([{ key: `version:${user.id}`, limit: 10, windowMs: 60 * MIN }]);
  const len = Number(request.headers.get('content-length') || 0);
  if (len > config().maxUploadBytes + 100 * 1024) throw new HttpError(413, 'Requête trop volumineuse.');
  const form = await request.formData();
  return json(await addVersion(user, intParam(id), form, clientIp(request)), { status: 201 });
});
