import { route, json, readJson, clientIp, intParam } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { requireEventAccess } from '@/lib/rbac';
import { speakerSchema } from '@/lib/validation';
import { exec, nowSql, query } from '@/lib/db';
import { randomCode, randomToken, sha256 } from '@/lib/tokens';
import { audit } from '@/lib/audit';
import { invalidatePublic } from '@/lib/cache';

/** PR-02 / PR-05 — Conférenciers invités (fiche, inscription gratuite, prise en charge) */
export const GET = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), 'read');
  const speakers = await query('SELECT * FROM invited_speakers WHERE event_id = ? ORDER BY id', [event.id]);
  return json({ speakers });
});

export const POST = route(async (request, ctx) => {
  const user = await requireUser();
  const { id } = await ctx.params;
  const { event } = await requireEventAccess(user, intParam(id), ['manage', 'chair']);
  const data = speakerSchema.parse(await readJson(request, 4096));
  const now = nowSql();

  const speakerEmail = data.email || `invite.${randomCode(6).toLowerCase()}@invite.ubma.dz`;
  let regId;
  try {
    const r = await exec(
      `INSERT INTO registrations (event_id, user_id, category, attendance_mode, full_name, email, institution,
                                  consent_given, consent_at, amount, status, access_token_hash, badge_code, paid_at, created_at)
       VALUES (?, NULL, 'speaker', ?, ?, ?, ?, 1, ?, 0, 'paid', ?, ?, ?, ?)`,
      [event.id, data.delivery_mode === 'remote' ? 'online' : 'presential', data.full_name, speakerEmail, data.affiliation, now,
        sha256(randomToken(32)), randomCode(20), now, now],
    );
    regId = r.insertId;
  } catch {
    regId = null;
  }

  const res = await exec(
    `INSERT INTO invited_speakers (event_id, full_name, email, affiliation, talk_title, delivery_mode, travel_cost, accommodation_cost, registration_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [event.id, data.full_name, data.email || null, data.affiliation, data.talk_title, data.delivery_mode, data.travel_cost, data.accommodation_cost, regId, now],
  );
  await audit({
    eventId: event.id, actorId: user.id, action: 'event.speaker_added', targetType: 'event', targetId: event.id,
    details: { name: data.full_name, mode: data.delivery_mode }, ip: clientIp(request),
  });
  invalidatePublic();
  return json({ id: res.insertId, registration_id: regId }, { status: 201 });
});
