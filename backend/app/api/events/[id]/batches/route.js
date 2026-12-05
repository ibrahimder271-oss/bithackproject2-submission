import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { batchCreateSchema } from '@/lib/validation';
import { requireEventAccess } from '@/lib/rbac';
import { createAndSubmitBatch } from '@/lib/requests';

/** Regroupe un grand volume de demandes en un lot d'approbation N2 (Doyen) → N3 (Directeur/Rectorat) */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['requestsTriage', 'manage']);
  const data = batchCreateSchema.parse(await readJson(request, 32768));
  const res = await createAndSubmitBatch(event, user, data, clientIp(request));
  return json(res, { status: 201 });
});
