import { z } from 'zod';
import { route, json, readJson } from '@/lib/http';
import { requireMockKey } from '@/lib/mockAuth';
import { index } from '@/lib/mocks/asjp';
import { text } from '@/lib/validation';

const schema = z.strictObject({
  volumeTitle: text(3, 300, 'Le titre'),
  year: z.string().regex(/^\d{4}$/),
  papers: z.array(z.strictObject({
    number: z.string().max(30), title: text(2, 300, 'Titre'), authors: z.string().max(1000), keywords: z.string().max(400),
  })).max(500),
});

/** MOCK ASJP / CERIST — Indexation et attribution de DOI */
export const POST = route(async (request) => {
  requireMockKey(request);
  return json(await index(schema.parse(await readJson(request, 500000))), { status: 201 });
});
