import { route, json, badRequest } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { checkAvailability, listRooms } from '@/lib/mocks/r13';

/** EV-05 — Salles R13 et vérification de disponibilité (API simulée) */
export const GET = route(async (request) => {
  await requireUser();
  const sp = request.nextUrl.searchParams;
  const room = sp.get('room');
  if (!room) return json({ rooms: await listRooms() });
  const start = sp.get('start');
  const end = sp.get('end');
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  if (!/^[A-Z0-9-]{2,30}$/.test(room) || !dateRe.test(start || '') || !dateRe.test(end || '') || end < start) {
    throw badRequest('Paramètres de disponibilité invalides.');
  }
  return json(await checkAvailability(room, start, end, sp.get('ignore') || null));
});
