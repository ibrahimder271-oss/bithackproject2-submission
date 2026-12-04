import { route, json } from '@/lib/http';
import { clearSessionCookie, currentUser } from '@/lib/auth';
import { exec } from '@/lib/db';

export const POST = route(async () => {
  const user = await currentUser();
  // Incrémente token_version : tous les JWT déjà émis pour ce compte deviennent invalides
  if (user) await exec('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [user.id]);
  await clearSessionCookie();
  return json({ ok: true });
});
