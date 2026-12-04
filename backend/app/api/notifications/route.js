import { z } from 'zod';
import { route, json, readJson } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { exec, nowSql, placeholders, query } from '@/lib/db';

export const GET = route(async () => {
  const user = await requireUser();
  const rows = await query(
    'SELECT id, subject, body, link, read_at, created_at FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 100',
    [user.id],
  );
  return json({ notifications: rows });
});

const schema = z.strictObject({ ids: z.array(z.coerce.number().int().positive()).max(200).optional(), all: z.boolean().optional() });

/** Marquer comme lues (uniquement ses propres notifications) */
export const POST = route(async (request) => {
  const user = await requireUser();
  const { ids, all } = schema.parse(await readJson(request, 8192));
  if (all) await exec('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL', [nowSql(), user.id]);
  else if (ids?.length) {
    await exec(`UPDATE notifications SET read_at = ? WHERE user_id = ? AND id IN (${placeholders(ids)})`, [nowSql(), user.id, ...ids]);
  }
  return json({ ok: true });
});
