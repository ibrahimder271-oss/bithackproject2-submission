import { route, json, readJson, clientIp, notFound, badRequest } from '@/lib/http';
import { acceptInviteSchema } from '@/lib/validation';
import { exec, nowSql, one } from '@/lib/db';
import { createSessionToken, hashPassword, setSessionCookie, sha256 } from '@/lib/auth';
import { enforce, MIN } from '@/lib/rateLimit';
import { audit } from '@/lib/audit';

async function findInvite(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const user = await one(
    'SELECT id, email, full_name, institution, invite_expires_at, token_version FROM users WHERE invite_token_hash = ?',
    [sha256(token)],
  );
  if (!user || !user.invite_expires_at || user.invite_expires_at < nowSql()) return null;
  return user;
}

/** GET ?token= : informations de l'invitation (membre externe du comité, EV-03) */
export const GET = route(async (request) => {
  enforce([{ key: `invite:${clientIp(request)}`, limit: 30, windowMs: 15 * MIN }]);
  const user = await findInvite(request.nextUrl.searchParams.get('token'));
  if (!user) throw notFound('Invitation invalide ou expirée.');
  return json({ email: user.email, full_name: user.full_name, institution: user.institution });
});

/** POST : activation du compte invité (choix du mot de passe) puis connexion */
export const POST = route(async (request) => {
  const ip = clientIp(request);
  enforce([{ key: `invite-accept:${ip}`, limit: 10, windowMs: 15 * MIN }]);
  const data = acceptInviteSchema.parse(await readJson(request, 4096));
  const user = await findInvite(data.token);
  if (!user) throw badRequest('Invitation invalide ou expirée.');
  const now = nowSql();
  await exec(
    'UPDATE users SET password_hash = ?, full_name = ?, invite_token_hash = NULL, invite_expires_at = NULL, is_active = 1 WHERE id = ?',
    [await hashPassword(data.password), data.full_name, user.id],
  );
  await exec('UPDATE committee_members SET accepted_at = ? WHERE user_id = ? AND accepted_at IS NULL', [now, user.id]);
  await audit({ actorId: user.id, action: 'auth.invite_accepted', targetType: 'user', targetId: user.id, ip });
  await setSessionCookie(await createSessionToken(user));
  return json({ ok: true });
});
