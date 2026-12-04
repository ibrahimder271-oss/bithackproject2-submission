import { route, json, readJson, clientIp, intParam, conflict } from '@/lib/http';
import { requireUser, randomToken, sha256 } from '@/lib/auth';
import { committeeSchema } from '@/lib/validation';
import { requireEventAccess } from '@/lib/rbac';
import { exec, nowSql, one, toSqlDateTime } from '@/lib/db';
import { audit } from '@/lib/audit';
import { notify, notifyUser } from '@/lib/notify';
import { config } from '@/lib/config';
import { invalidatePublic } from '@/lib/cache';
import { enforce, MIN } from '@/lib/rateLimit';

/** EV-03 — Ajout d'un membre interne ou externe ; un externe reçoit une invitation */
export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'manage');
  enforce([{ key: `committee:${user.id}`, limit: 60, windowMs: 60 * MIN }]);
  const data = committeeSchema.parse(await readJson(request, 4096));
  const ip = clientIp(request);
  const now = nowSql();

  if (data.role === 'chair') {
    const chair = await one(`SELECT id FROM committee_members WHERE event_id = ? AND role = 'chair'`, [event.id]);
    if (chair) throw conflict('Le comité a déjà un président.');
  }

  let target = await one('SELECT id, role, is_active, password_hash FROM users WHERE email = ?', [data.email]);
  let inviteLink = null;
  if (!target) {
    if (!data.is_external) throw conflict("Aucun compte universitaire n'existe pour cet e-mail. Cochez « membre externe » pour l'inviter.");
    const token = randomToken(32);
    const res = await exec(
      `INSERT INTO users (email, full_name, role, institution, invite_token_hash, invite_expires_at, created_at)
       VALUES (?, ?, 'EXT', ?, ?, ?, ?)`,
      [data.email, data.full_name, data.affiliation, sha256(token), toSqlDateTime(Date.now() + 14 * 24 * 3600 * 1000), now],
    );
    target = { id: res.insertId, password_hash: null };
    inviteLink = `/invite.html#token=${token}`;
  } else if (data.is_external && !target.password_hash) {
    // Compte invité pas encore activé : nouveau lien
    const token = randomToken(32);
    await exec('UPDATE users SET invite_token_hash = ?, invite_expires_at = ? WHERE id = ?',
      [sha256(token), toSqlDateTime(Date.now() + 14 * 24 * 3600 * 1000), target.id]);
    inviteLink = `/invite.html#token=${token}`;
  }

  const res = await exec(
    `INSERT INTO committee_members (event_id, user_id, role, affiliation, is_external, invited_at, accepted_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [event.id, target.id, data.role, data.affiliation, data.is_external ? 1 : 0, now, inviteLink ? null : now],
  );
  await audit({ eventId: event.id, actorId: user.id, action: 'committee.added', targetType: 'event', targetId: event.id,
    details: { member: data.full_name, role: data.role, external: data.is_external }, ip });

  const roleLabel = data.role === 'chair' ? 'président(e)' : 'évaluateur(trice)';
  if (inviteLink) {
    await notify({
      email: data.email,
      subject: `Invitation au comité scientifique — ${event.title}`,
      body: `Bonjour ${data.full_name},\n${event.organizer_name} vous invite à rejoindre le comité scientifique de « ${event.title} » en tant que ${roleLabel}.\nActivez votre espace (lien valable 14 jours) :`,
      link: inviteLink,
    });
  } else {
    await notifyUser(target.id, `Comité scientifique — ${event.title}`,
      `Vous avez été ajouté(e) au comité scientifique de « ${event.title} » en tant que ${roleLabel}.`, '/app.html#/reviews');
  }
  invalidatePublic();
  // En mode démo uniquement, le lien est renvoyé à l'organisateur pour la démonstration (sinon : e-mail seulement)
  return json({ id: res.insertId, invited: !!inviteLink, invite_link: config().demoMode ? inviteLink : undefined }, { status: 201 });
});
