import { route, json, readJson, notFound, conflict } from '@/lib/http';
import { surveySchema } from '@/lib/validation';
import { exec, one, query } from '@/lib/db';
import { registrationByToken } from '@/lib/registrations';
import { invalidatePublic } from '@/lib/cache';

/** Bonus M6 — Questionnaire de satisfaction post-événement */
export const GET = route(async (_request, ctx) => {
  const { slug } = await ctx.params;
  const ev = await one(`SELECT id FROM events WHERE slug = ? AND status IN ('validated','closed')`, [String(slug).slice(0, 120)]);
  if (!ev) throw notFound('Événement introuvable.');
  const [agg, comments] = await Promise.all([
    one(
      `SELECT COUNT(*) AS count, ROUND(AVG(overall_rating), 2) AS avg_overall,
              ROUND(AVG(org_rating), 2) AS avg_org, ROUND(AVG(scientific_rating), 2) AS avg_scientific
         FROM event_surveys WHERE event_id = ?`,
      [ev.id],
    ),
    query(`SELECT overall_rating, comment, created_at FROM event_surveys WHERE event_id = ? AND comment IS NOT NULL AND comment <> '' ORDER BY id DESC LIMIT 10`, [ev.id]),
  ]);
  return json({
    summary: {
      count: Number(agg?.count || 0),
      avg_overall: agg?.avg_overall == null ? null : Number(agg.avg_overall),
      avg_org: agg?.avg_org == null ? null : Number(agg.avg_org),
      avg_scientific: agg?.avg_scientific == null ? null : Number(agg.avg_scientific),
    },
    comments,
  });
});

export const POST = route(async (request, ctx) => {
  const { slug } = await ctx.params;
  const ev = await one(`SELECT id FROM events WHERE slug = ? AND status IN ('validated','closed')`, [String(slug).slice(0, 120)]);
  if (!ev) throw notFound('Événement introuvable.');
  const data = surveySchema.parse(await readJson(request, 4096));
  const token = request.headers.get('x-registration-token');
  const reg = token ? await registrationByToken(token) : null;
  if (reg && reg.event_id !== ev.id) throw conflict('Token incompatible avec cet événement.');
  try {
    await exec(
      `INSERT INTO event_surveys (event_id, registration_id, overall_rating, org_rating, scientific_rating, comment)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [ev.id, reg?.id ?? null, data.overall_rating, data.org_rating, data.scientific_rating, data.comment || null],
    );
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') throw conflict('Vous avez déjà soumis un avis pour cette manifestation.');
    throw err;
  }
  invalidatePublic();
  return json({ saved: true }, { status: 201 });
});
