import { z } from 'zod';
import { route, json, readJson, conflict } from '@/lib/http';
import { requireMockKey } from '@/lib/mockAuth';
import { reserve } from '@/lib/mocks/r13';
import { dateOnly, text } from '@/lib/validation';

const schema = z.strictObject({ room: z.string().regex(/^[A-Z0-9-]{2,30}$/), start: dateOnly, end: dateOnly, holder: text(2, 200, 'Le titulaire') });

/** MOCK R13 — Réservation (409 si la salle est déjà réservée) */
export const POST = route(async (request) => {
  requireMockKey(request);
  const d = schema.parse(await readJson(request, 2048));
  const r = await reserve(d.room, d.start, d.end, d.holder);
  if (!r.ok) throw conflict(r.reason, r.conflicts);
  return json(r, { status: 201 });
});
