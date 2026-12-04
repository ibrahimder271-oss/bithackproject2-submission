import { route, json } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { query } from '@/lib/db';

export const GET = route(async () => {
  await requireUser();
  const rows = await query('SELECT id, type, name, parent_id FROM entities ORDER BY type, name');
  return json({ entities: rows });
});
