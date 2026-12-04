import { route, json, badRequest } from '@/lib/http';
import { requireMockKey } from '@/lib/mockAuth';
import { checkAvailability } from '@/lib/mocks/r13';

/** MOCK R13 — Disponibilité : ?room=&start=YYYY-MM-DD&end=YYYY-MM-DD */
export const GET = route(async (request) => {
  requireMockKey(request);
  const sp = request.nextUrl.searchParams;
  const [room, start, end] = [sp.get('room'), sp.get('start'), sp.get('end')];
  if (!/^[A-Z0-9-]{2,30}$/.test(room || '') || !/^\d{4}-\d{2}-\d{2}$/.test(start || '') || !/^\d{4}-\d{2}-\d{2}$/.test(end || '')) {
    throw badRequest('Paramètres invalides.');
  }
  return json(await checkAvailability(room, start, end));
});
