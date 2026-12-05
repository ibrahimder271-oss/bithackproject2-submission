import { route, json, readJson } from '@/lib/http';
import { collaborationSchema } from '@/lib/validation';
import { exec, query } from '@/lib/db';
import { notify, notifyUser } from '@/lib/notify';
import { enforce, MIN } from '@/lib/rateLimit';

/** Collaborations inter-universitaires & Grandes Compétitions Étudiantes (Public GET + Proposition POST) */
export const GET = route(async () => {
  const [collaborations, competitions, partners] = await Promise.all([
    query(
      `SELECT c.id, c.kind, c.title, c.organization_name, c.organization_type, c.city_country,
              c.description, c.objectives, c.proposed_dates, c.expected_participants,
              c.prizes_or_contribution, c.linked_event_id, c.created_at,
              e.slug AS linked_event_slug, e.title AS linked_event_title
         FROM collaborations c
         LEFT JOIN events e ON e.id = c.linked_event_id AND e.status IN ('validated','closed')
        WHERE c.status = 'approved'
        ORDER BY c.created_at DESC`,
    ),
    query(
      `SELECT e.id, e.slug, e.type, e.custom_type, e.scope, e.format, e.title, e.title_en, e.cover_image,
              e.description, e.start_date, e.end_date, e.location, e.competition_prizes, e.competition_rules,
              e.partner_universities, e.status, en.name AS entity_name
         FROM events e
         JOIN entities en ON en.id = e.entity_id
        WHERE e.is_competition = 1 AND e.status IN ('validated','closed')
        ORDER BY e.start_date`,
    ),
    query(
      `SELECT p.name, p.kind, p.logo_url, p.website, e.slug AS event_slug, e.title AS event_title
         FROM event_partners p
         JOIN events e ON e.id = p.event_id
        WHERE e.status IN ('validated','closed')
        ORDER BY p.id DESC LIMIT 20`,
    ),
  ]);
  return json({ collaborations, competitions, partners });
});

export const POST = route(async (request) => {
  const ip = request.headers.get('x-forwarded-for') || 'local';
  enforce([{ key: `collab:${ip}`, limit: 10, windowMs: 60 * MIN }]);
  const data = collaborationSchema.parse(await readJson(request, 12000));
  const res = await exec(
    `INSERT INTO collaborations
       (kind, title, organization_name, organization_type, city_country, contact_name, contact_email, contact_phone,
        description, objectives, proposed_dates, expected_participants, prizes_or_contribution, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted')`,
    [
      data.kind, data.title, data.organization_name, data.organization_type, data.city_country || null,
      data.contact_name, data.contact_email, data.contact_phone || null, data.description,
      data.objectives || null, data.proposed_dates || null, data.expected_participants || null,
      data.prizes_or_contribution || null,
    ],
  );

  await notify({
    email: data.contact_email,
    subject: `Proposition de collaboration reçue — ${data.title}`,
    body: `Bonjour ${data.contact_name},\nVotre proposition de collaboration / compétition (« ${data.title} » — ${data.organization_name}) a bien été transmise à l'Université Badji Mokhtar - Annaba pour examen par le Rectorat et les Facultés.`,
    link: '/collaborations.html',
  });

  const reviewers = await query(`SELECT id FROM users WHERE role IN ('N3','N2') AND is_active = 1`);
  for (const r of reviewers) {
    await notifyUser(r.id, `Nouvelle collaboration proposée — ${data.organization_name}`,
      `${data.organization_name} propose : « ${data.title} » (${data.kind}). Examinez la demande depuis votre tableau de bord.`,
      '/app.html');
  }

  return json({ id: res.insertId, status: 'submitted' }, { status: 201 });
});
