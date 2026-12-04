import { route, json, readJson, clientIp, HttpError } from '@/lib/http';
import { loginSchema } from '@/lib/validation';
import { exec, nowSql, one, toSqlDateTime } from '@/lib/db';
import { createSessionToken, setSessionCookie, verifyPassword } from '@/lib/auth';
import { check, enforce, record, MIN } from '@/lib/rateLimit';
import { audit } from '@/lib/audit';

const LOCK_AFTER = 5;          // échecs consécutifs avant verrouillage
const LOCK_MINUTES = 15;

export const POST = route(async (request) => {
  const ip = clientIp(request);
  const body = await readJson(request, 4096);
  const { email, password } = loginSchema.parse(body);

  // Anti brute force : seuls les ÉCHECS sont comptés, par IP et par compte ; plafond global de requêtes
  const failureRules = [
    { key: `login:ip:${ip}`, limit: 10, windowMs: 15 * MIN },
    { key: `login:acct:${email}`, limit: 5, windowMs: 15 * MIN },
  ];
  check(failureRules);
  enforce([{ key: 'login:global', limit: 300, windowMs: MIN }]);

  const user = await one(
    'SELECT id, email, password_hash, full_name, role, is_active, token_version, locked_until FROM users WHERE email = ?',
    [email],
  );
  if (user?.locked_until && user.locked_until > nowSql()) {
    throw new HttpError(429, 'Compte temporairement verrouillé après plusieurs échecs. Réessayez plus tard.');
  }
  const ok = await verifyPassword(password, user?.password_hash);
  if (!user || !ok || !user.is_active) {
    if (user) {
      await exec(
        `UPDATE users SET failed_logins = failed_logins + 1,
                locked_until = IF(failed_logins + 1 >= ?, ?, locked_until) WHERE id = ?`,
        [LOCK_AFTER, toSqlDateTime(Date.now() + LOCK_MINUTES * MIN), user.id],
      );
      await audit({ actorId: user.id, action: 'auth.login_failed', targetType: 'user', targetId: user.id, ip });
    }
    record(failureRules);
    throw new HttpError(401, 'E-mail ou mot de passe incorrect.');
  }
  await exec('UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ? WHERE id = ?', [nowSql(), user.id]);
  await audit({ actorId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id, ip });
  await setSessionCookie(await createSessionToken(user));
  return json({ user: { id: user.id, email: user.email, full_name: user.full_name, role: user.role } });
});
