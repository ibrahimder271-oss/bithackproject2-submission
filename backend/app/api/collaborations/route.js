import { route, json, forbidden } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { query } from '@/lib/db';

/** Liste interne des propositions de collaborations inter-universitaires (Rectorat N3, Doyens N2, Organisateurs) */
export const GET = route(async () => {
  const user = await requireUser();
  if (!['N3', 'N2', 'N1', 'N4', 'A2'].includes(user.role)) throw forbidden();
  const rows = await query(
    `SELECT c.*, e.slug AS linked_event_slug, e.title AS linked_event_title, u.full_name AS reviewer_name
       FROM collaborations c
       LEFT JOIN events e ON e.id = c.linked_event_id
       LEFT JOIN users u ON u.id = c.reviewed_by
      ORDER BY FIELD(c.status, 'submitted', 'approved', 'rejected'), c.created_at DESC`,
  );
  return json({ collaborations: rows });
});
