import { route, json, forbidden } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { canCreateEvent } from '@/lib/rbac';
import { one, query } from '@/lib/db';

/** Recherche de comptes internes pour constituer le comité ou les collaborateurs */
export const GET = route(async (request) => {
  const user = await requireUser();
  if (!canCreateEvent(user)) {
    const col = await one('SELECT id FROM event_collaborators WHERE user_id = ? AND can_edit_event = 1 LIMIT 1', [user.id]);
    if (!col) throw forbidden();
  }
  const q = (request.nextUrl.searchParams.get('q') || '').trim().slice(0, 60);
  if (q.length < 2) return json({ users: [] });
  const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = await query(
    `SELECT id, full_name, email, institution, specialty, role FROM users
      WHERE is_active = 1 AND password_hash IS NOT NULL AND (full_name LIKE ? OR email LIKE ? OR specialty LIKE ?) ORDER BY full_name LIMIT 15`,
    [like, like, like],
  );
  return json({ users: rows });
});
