import { route, json, readJson, clientIp, intParam, forbidden, notFound } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { collaborationReviewSchema } from '@/lib/validation';
import { exec, nowSql, one } from '@/lib/db';
import { audit } from '@/lib/audit';
import { notify } from '@/lib/notify';
import { randomCode } from '@/lib/tokens';

/** Validation / refus d'une proposition de collaboration inter-universitaire ou compétition étudiante */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  if (!['N3', 'N2', 'N4', 'A2'].includes(user.role)) throw forbidden('Réservé au Rectorat, aux Facultés ou organisateurs habilités.');
  const { id } = await ctx.params;
  const col = await one('SELECT * FROM collaborations WHERE id = ?', [intParam(id)]);
  if (!col) throw notFound('Proposition introuvable.');
  const data = collaborationReviewSchema.parse(await readJson(request, 4096));

  let linkedEventId = col.linked_event_id;
  if (data.status === 'approved' && data.create_event_draft && !linkedEventId) {
    const slug = `collab-${randomCode(6).toLowerCase()}`;
    const ent = user.entity_id || (await one(`SELECT id FROM entities WHERE type IN ('department','faculty','university') ORDER BY id LIMIT 1`))?.id;
    const isComp = col.kind === 'student_competition' ? 1 : 0;
    const r = await exec(
      `INSERT INTO events (slug, type, custom_type, scope, format, is_competition, competition_prizes, partner_universities,
                           title, description, objectives, organizer_id, entity_id, location, status)
       VALUES (?, 'autre', ?, 'national', 'hybrid', ?, ?, ?, ?, ?, ?, ?, ?, 'UBMA Annaba', 'draft')`,
      [
        slug,
        isComp ? 'Compétition nationale étudiante' : 'Événement en collaboration inter-universitaire',
        isComp,
        col.prizes_or_contribution || null,
        col.organization_name,
        col.title,
        col.description,
        col.objectives || col.description,
        user.id,
        ent,
      ],
    );
    linkedEventId = r.insertId;
  }

  await exec(
    `UPDATE collaborations SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = ?, linked_event_id = ? WHERE id = ?`,
    [data.status, data.review_note || null, user.id, nowSql(), linkedEventId, col.id],
  );
  await audit({
    eventId: linkedEventId, actorId: user.id, action: `collaboration.${data.status}`,
    targetType: 'collaboration', targetId: col.id, details: { org: col.organization_name }, ip: clientIp(request),
  });
  await notify({
    email: col.contact_email,
    subject: `Collaboration ${data.status === 'approved' ? 'approuvée' : 'refusée'} — ${col.title}`,
    body: `Votre proposition avec l'UBMA (« ${col.title} ») a été ${data.status === 'approved' ? 'approuvée' : 'refusée'}.${data.review_note ? `\nNote : ${data.review_note}` : ''}`,
    link: '/collaborations.html',
  });
  return json({ status: data.status, linked_event_id: linkedEventId });
});
