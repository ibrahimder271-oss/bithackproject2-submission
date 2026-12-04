import { z } from 'zod';
import { route, json, readJson } from '@/lib/http';
import { requireMockKey } from '@/lib/mockAuth';
import { archive } from '@/lib/mocks/bib';
import { text } from '@/lib/validation';

const schema = z.strictObject({
  title: text(3, 300, 'Le titre'),
  year: z.string().regex(/^\d{4}$/),
  editors: z.array(text(2, 150, 'Éditeur')).min(1).max(10),
  papers: z.array(z.strictObject({ number: z.string().max(30), title: text(2, 300, 'Titre'), authors: z.string().max(1000) })).max(500),
});

/** MOCK BIB — Archivage d'actes → référence bibliographique */
export const POST = route(async (request) => {
  requireMockKey(request);
  return json(await archive(schema.parse(await readJson(request, 500000))), { status: 201 });
});
