import { route, json, readJson, clientIp, conflict } from '@/lib/http';
import { signupSchema } from '@/lib/validation';
import { exec, nowSql, one } from '@/lib/db';
import { createSessionToken, hashPassword, setSessionCookie } from '@/lib/auth';
import { enforce, MIN } from '@/lib/rateLimit';
import { audit } from '@/lib/audit';

/** Création de compte EXTERNE (auteurs / participants sans compte universitaire) */
export const POST = route(async (request) => {
  const ip = clientIp(request);
  enforce([
    { key: `signup:ip:${ip}`, limit: 5, windowMs: 60 * MIN },
    { key: 'signup:global', limit: 60, windowMs: MIN },
  ]);
  const data = signupSchema.parse(await readJson(request, 4096));
  const exists = await one('SELECT id FROM users WHERE email = ?', [data.email]);
  if (exists) throw conflict('Un compte existe déjà avec cette adresse e-mail.');
  const hash = await hashPassword(data.password);
  const res = await exec(
    `INSERT INTO users (email, password_hash, full_name, role, institution, created_at) VALUES (?, ?, ?, 'EXT', ?, ?)`,
    [data.email, hash, data.full_name, data.institution, nowSql()],
  );
  await audit({ actorId: res.insertId, action: 'auth.signup', targetType: 'user', targetId: res.insertId, ip });
  const user = { id: res.insertId, token_version: 0 };
  await setSessionCookie(await createSessionToken(user));
  return json({ user: { id: res.insertId, email: data.email, full_name: data.full_name, role: 'EXT' } }, { status: 201 });
});
