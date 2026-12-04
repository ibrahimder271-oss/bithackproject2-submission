import { route, json } from '@/lib/http';
import { requireMockKey } from '@/lib/mockAuth';
import { listRooms } from '@/lib/mocks/r13';

/** MOCK R13 — Liste des salles */
export const GET = route(async (request) => {
  requireMockKey(request);
  return json({ rooms: await listRooms() });
});
