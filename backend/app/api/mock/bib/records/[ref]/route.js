import { route, json, notFound } from '@/lib/http';
import { requireMockKey } from '@/lib/mockAuth';
import { getRecord } from '@/lib/mocks/bib';

/** MOCK BIB — Notice d'un enregistrement */
export const GET = route(async (request, ctx) => {
  requireMockKey(request);
  const { ref } = await ctx.params;
  const rec = await getRecord(String(ref).slice(0, 80));
  if (!rec) throw notFound();
  return json(rec);
});
