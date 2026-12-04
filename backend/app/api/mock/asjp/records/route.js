import { route, json, notFound, badRequest } from '@/lib/http';
import { requireMockKey } from '@/lib/mockAuth';
import { getRecord } from '@/lib/mocks/asjp';

/** MOCK ASJP — Résolution d'un DOI : ?doi= */
export const GET = route(async (request) => {
  requireMockKey(request);
  const doi = request.nextUrl.searchParams.get('doi') || '';
  if (!/^10\.[\w.\/-]{3,70}$/.test(doi)) throw badRequest('DOI invalide.');
  const rec = await getRecord(doi);
  if (!rec) throw notFound();
  return json(rec);
});
