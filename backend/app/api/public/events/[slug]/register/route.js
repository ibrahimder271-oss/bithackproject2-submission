import { route, json, readJson, clientIp, notFound, badRequest } from '@/lib/http';
import { currentUser } from '@/lib/auth';
import { registrationSchema } from '@/lib/validation';
import { one } from '@/lib/db';
import { createRegistration } from '@/lib/registrations';
import { loadEvent } from '@/lib/rbac';
import { enforce, MIN } from '@/lib/rateLimit';

/** IN-01 / RG-12 — Inscription en ligne avec consentement explicite */
export const POST = route(async (request, ctx) => {
  const ip = clientIp(request);
  enforce([
    { key: `register:ip:${ip}`, limit: 10, windowMs: 15 * MIN },
    { key: 'register:global', limit: 600, windowMs: MIN },
  ]);
  const { slug } = await ctx.params;
  const row = await one(`SELECT id FROM events WHERE slug = ? AND status = 'validated'`, [String(slug).slice(0, 120)]);
  if (!row) throw notFound('Événement introuvable.');
  const data = registrationSchema.parse(await readJson(request, 4096));
  if (data.consent === false) {
    throw badRequest('Votre consentement au traitement des données personnelles (loi 18-07) est obligatoire.');
  }
  const user = await currentUser();
  const result = await createRegistration(await loadEvent(row.id), data, user?.id ?? null, ip);
  return json(result, { status: 201 });
});
