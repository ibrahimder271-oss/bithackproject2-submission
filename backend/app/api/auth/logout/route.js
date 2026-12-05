import { route, json } from '@/lib/http';
import { clearSessionCookie, currentUser } from '@/lib/auth';
import { exec } from '@/lib/db';

export const POST = route(async () => {
  const user = await currentUser();
  if (user) await exec('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [user.id]);
  await clearSessionCookie();
  return json({ ok: true });
});
