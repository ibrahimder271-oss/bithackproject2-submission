import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireRole } from '@/lib/auth';
import { batchValidateSchema } from '@/lib/validation';
import { requireEventAccess } from '@/lib/rbac';
import { validateRequestBatch } from '@/lib/requests';

/** Validation groupée d'un lot de demandes par le Doyen (N2) puis le Directeur / Rectorat (N3) */
export const POST = route(async (request, ctx) => {
  const user = await requireRole('N2', 'N3');
  const { id, batchId } = await ctx.params;
  const { event, access } = await requireEventAccess(user, intParam(id), ['batchValidateN2', 'batchValidateN3']);
  const data = batchValidateSchema.parse(await readJson(request, 32768));
  const res = await validateRequestBatch(event, intParam(batchId), user, access, data, clientIp(request));
  return json(res);
});
