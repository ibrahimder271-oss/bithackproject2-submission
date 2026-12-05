import { Buffer } from 'node:buffer';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { config } from './config.js';
import { exec, nowSql, one, query, toSqlDateTime, tx } from './db.js';
import { randomCode, randomToken, sha256 } from './tokens.js';
import { audit } from './audit.js';
import { notify, notifyUser } from './notify.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from './errors.js';
import { buildAttestation, buildBadge, buildReceipt, buildRoleAttestation, ensureDocument } from './documents.js';
import { GENERATED_DIR } from './storage.js';
import { CATEGORY_LABELS, COMMITTEE_ROLE_LABELS, formatMoney } from './labels.js';
import { loadEvent } from './rbac.js';

const ATTEMPT_TTL_MIN = 30;

export function eventOpenForRegistration(event) {
  if (event.status !== 'validated') return false;
  const today = new Date().toISOString().slice(0, 10);
  return !event.end_date || event.end_date >= today;
}

/** IN-01 — Inscription (mode présentiel/en ligne, consentement RG-12, capacité RG-10, tarif serveur RG-09) */
export async function createRegistration(event, data, userId, ip) {
  if (!eventOpenForRegistration(event)) throw conflict('Les inscriptions ne sont pas ouvertes pour cet événement.');
  const mode = data.attendance_mode || 'presential';
  if (event.format === 'online' && mode === 'presential') {
    throw badRequest('Cet événement se déroule uniquement en ligne.');
  }
  if (event.format === 'presential' && mode === 'online') {
    throw badRequest('Cet événement se déroule uniquement en présentiel.');
  }

  const fee = await one('SELECT amount, amount_online FROM event_fees WHERE event_id = ? AND category = ?', [event.id, data.category]);
  if (!fee) throw badRequest('Catégorie non proposée pour cet événement.');
  const amount = mode === 'online' && fee.amount_online != null ? Number(fee.amount_online) : Number(fee.amount);

  const existing = await one('SELECT id, status FROM registrations WHERE event_id = ? AND email = ?', [event.id, data.email]);
  if (existing) {
    const token = randomToken(32);
    await exec('UPDATE registrations SET resume_token_hash = ? WHERE id = ?', [sha256(token), existing.id]);
    await notify({
      email: data.email,
      subject: `Votre inscription — ${event.title}`,
      body: `Une inscription existe déjà pour cette adresse (statut : ${existing.status === 'paid' ? 'payée' : 'en attente de paiement'}).\nUtilisez ce lien personnel pour la retrouver et, si besoin, finaliser le paiement :`,
      link: `/register.html?event=${encodeURIComponent(event.slug)}#token=${token}`,
    });
    throw conflict("Une inscription existe déjà pour cette adresse e-mail. Un lien de reprise vient d'y être envoyé.");
  }

  let initialStatus = 'pending_payment';
  if (mode === 'presential' && event.max_capacity != null) {
    const { taken } = await one(
      `SELECT COUNT(*) AS taken FROM registrations WHERE event_id = ? AND attendance_mode = 'presential' AND status NOT IN ('cancelled','waitlisted')`,
      [event.id],
    );
    if (Number(taken) >= Number(event.max_capacity)) {
      if (!data.allow_waitlist) throw conflict('La capacité maximale en présentiel est atteinte (RG-10).');
      initialStatus = 'waitlisted';
    }
  }

  const token = randomToken(32);
  const badgeCode = randomCode(20);
  const now = nowSql();
  const res = await exec(
    `INSERT INTO registrations (event_id, user_id, category, attendance_mode, full_name, email, phone, institution,
                                dietary_needs, accessibility_needs, needs_meal,
                                consent_given, consent_at, amount, status, access_token_hash, badge_code, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
    [event.id, userId, data.category, mode, data.full_name, data.email, data.phone, data.institution,
      data.dietary_needs || 'standard', data.accessibility_needs || null, data.needs_meal === false ? 0 : 1,
      now, amount, initialStatus, sha256(token), badgeCode, now],
  );
  await audit({
    eventId: event.id, actorId: userId, action: 'registration.created', targetType: 'registration', targetId: res.insertId,
    details: { category: data.category, attendance_mode: mode, amount, status: initialStatus }, ip,
  });
  await notify({
    userId,
    email: data.email,
    subject: initialStatus === 'waitlisted' ? `Liste d'attente — ${event.title}` : `Inscription enregistrée — ${event.title}`,
    body: initialStatus === 'waitlisted'
      ? `La capacité présentielle étant atteinte, votre demande a été placée en liste d'attente (IN-05). Vous serez notifié(e) automatiquement dès qu'une place se libère :`
      : `Votre inscription (${CATEGORY_LABELS[data.category]}, ${mode === 'online' ? 'en ligne' : 'présentiel'}, ${formatMoney(amount)}) est enregistrée et en attente de paiement.\nConservez ce lien personnel pour suivre votre dossier :`,
    link: `/register.html?event=${encodeURIComponent(event.slug)}#token=${token}`,
  });
  return { token, amount, category: data.category, attendance_mode: mode, status: initialStatus };
}

/** IN-05 (Bonus) — Annulation d'inscription et libération automatique du premier inscrit en liste d'attente */
export async function cancelRegistration(reg, ip = null) {
  if (reg.status === 'cancelled') throw conflict('Inscription déjà annulée.');
  const event = await loadEvent(reg.event_id);
  const promoted = await tx(async (conn) => {
    await exec(`UPDATE registrations SET status = 'cancelled' WHERE id = ?`, [reg.id], conn);
    await exec(`DELETE FROM accommodation_bookings WHERE registration_id = ?`, [reg.id], conn);
    await audit({ eventId: event.id, actorId: reg.user_id, action: 'registration.cancelled', targetType: 'registration', targetId: reg.id, ip }, conn);

    if (reg.attendance_mode === 'presential' && reg.status !== 'waitlisted') {
      const nextWait = await one(
        `SELECT * FROM registrations WHERE event_id = ? AND attendance_mode = 'presential' AND status = 'waitlisted' ORDER BY id ASC LIMIT 1 FOR UPDATE`,
        [event.id], conn,
      );
      if (nextWait) {
        const resumeToken = randomToken(32);
        await exec(
          `UPDATE registrations SET status = 'pending_payment', resume_token_hash = ? WHERE id = ?`,
          [sha256(resumeToken), nextWait.id], conn,
        );
        await audit({ eventId: event.id, action: 'registration.waitlist_promoted', targetType: 'registration', targetId: nextWait.id, ip }, conn);
        return { nextWait, resumeToken };
      }
    }
    return null;
  });

  if (promoted) {
    await notify({
      userId: promoted.nextWait.user_id,
      email: promoted.nextWait.email,
      subject: `Place libérée ! Confirmez votre inscription — ${event.title}`,
      body: `Une place en présentiel vient de se libérer pour « ${event.title} ». Utilisez ce lien personnel pour finaliser votre paiement :`,
      link: `/register.html?event=${encodeURIComponent(event.slug)}#token=${promoted.resumeToken}`,
    });
  }
  return { cancelled: true, waitlist_promoted: !!promoted };
}

export async function registrationByToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return null;
  const h = sha256(token);
  return one('SELECT * FROM registrations WHERE access_token_hash = ? OR resume_token_hash = ?', [h, h]);
}

export async function requireRegistrationByToken(request) {
  const token = request.headers.get('x-registration-token');
  const reg = await registrationByToken(token);
  if (!reg) throw notFound('Inscription introuvable ou lien expiré.');
  return reg;
}

export async function expireStaleAttempts(registrationId = null) {
  const limit = toSqlDateTime(Date.now() - ATTEMPT_TTL_MIN * 60000);
  await exec(
    `UPDATE payment_attempts SET status = 'expired', failure_reason = 'Aucune réponse de la passerelle', updated_at = ?
      WHERE status = 'initiated' AND created_at < ? AND (? IS NULL OR registration_id = ?)`,
    [nowSql(), limit, registrationId, registrationId],
  );
}

/** IN-02 — Nouvel essai de paiement (pour soi, un tiers parrainé non inscrit, ou groupé) */
export async function initPayment(reg, gateway, ip, targetIds = null) {
  if (reg.status === 'cancelled') throw conflict('Inscription annulée.');
  const event = await loadEvent(reg.event_id);
  if (!eventOpenForRegistration(event)) throw conflict('Les paiements sont clos pour cet événement.');
  await expireStaleAttempts(reg.id);

  let targets = [reg];
  if (targetIds && targetIds.length) {
    const uniq = Array.from(new Set(targetIds.map(Number)));
    const ph = uniq.map(() => '?').join(',');
    const rows = await query(`SELECT * FROM registrations WHERE event_id = ? AND id IN (${ph})`, [reg.event_id, ...uniq]);
    if (rows.length !== uniq.length) throw notFound('Une ou plusieurs inscriptions cibles sont introuvables.');
    for (const r of rows) {
      if (r.id !== reg.id && r.sponsored_by_registration_id !== reg.id) {
        throw forbidden('Vous ne pouvez payer que pour votre inscription ou des personnes que vous parrainez.');
      }
      if (r.status === 'paid') throw conflict(`L'inscription de ${r.full_name} est déjà payée.`);
      if (r.status === 'cancelled') throw conflict(`L'inscription de ${r.full_name} est annulée.`);
      if (r.status === 'waitlisted') throw conflict(`L'inscription de ${r.full_name} est en liste d'attente.`);
    }
    targets = rows;
  } else {
    if (reg.status === 'paid') throw conflict('Cette inscription est déjà payée.');
    if (reg.status === 'waitlisted') throw conflict("Votre inscription est en liste d'attente : attendez qu'une place se libère.");
  }

  const totalAmount = targets.reduce((s, r) => s + Number(r.amount || 0), 0);
  const ref = `TX-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomCode(10)}`;
  const now = nowSql();

  await tx(async (conn) => {
    const att = await exec(
      `INSERT INTO payment_attempts (registration_id, transaction_ref, gateway, amount, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'initiated', ?, ?)`,
      [reg.id, ref, gateway, totalAmount, now, now],
      conn,
    );
    for (const t of targets) {
      await exec(
        `INSERT INTO payment_attempt_items (attempt_id, registration_id, amount) VALUES (?, ?, ?)`,
        [att.insertId, t.id, t.amount],
        conn,
      );
    }
    await audit({
      eventId: reg.event_id,
      action: 'payment.initiated',
      targetType: 'registration',
      targetId: reg.id,
      details: { ref, gateway, totalAmount, beneficiaries: targets.map((t) => t.id) },
      ip,
    }, conn);
  });

  return { transaction_ref: ref, amount: totalAmount, count: targets.length, gateway_url: `/pay.html#ref=${ref}` };
}

/**
 * Enregistre une personne NON inscrite comme tiers pris en charge par un participant déjà inscrit (`payerReg`).
 * Respecte strictement l'unicité (event_id, email) et recalcule le tarif côté serveur.
 */
export async function createSponsoredRegistration(payerReg, data, ip = null) {
  const event = await loadEvent(payerReg.event_id);
  if (!eventOpenForRegistration(event)) throw conflict('Les inscriptions ne sont pas ouvertes pour cet événement.');
  if (payerReg.status === 'cancelled') throw conflict('Inscription principale annulée.');

  const mode = data.attendance_mode || 'presential';
  const fee = await one('SELECT amount, amount_online FROM event_fees WHERE event_id = ? AND category = ?', [event.id, data.category]);
  if (!fee) throw badRequest('Catégorie non proposée pour cet événement.');
  const amount = mode === 'online' && fee.amount_online != null ? Number(fee.amount_online) : Number(fee.amount);

  const existing = await one('SELECT id, status, full_name FROM registrations WHERE event_id = ? AND email = ?', [event.id, data.email]);
  if (existing) {
    throw conflict(
      existing.status === 'paid'
        ? `${existing.full_name} (${data.email}) est déjà inscrit(e) et payé(e) pour cet événement.`
        : `Une inscription existe déjà pour ${data.email}. Cette personne doit utiliser son lien personnel.`,
    );
  }

  const guestToken = randomToken(32);
  const badgeCode = randomCode(20);
  const now = nowSql();
  const res = await exec(
    `INSERT INTO registrations
       (event_id, user_id, sponsored_by_registration_id, category, attendance_mode, full_name, email, phone, institution,
        consent_given, consent_at, amount, status, access_token_hash, badge_code, created_at)
     VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'pending_payment', ?, ?, ?)`,
    [
      event.id, payerReg.id, data.category, mode, data.full_name, data.email, data.phone || null,
      data.institution, now, amount, sha256(guestToken), badgeCode, now,
    ],
  );

  await audit({
    eventId: event.id,
    action: 'registration.sponsored',
    targetType: 'registration',
    targetId: res.insertId,
    details: { sponsor_id: payerReg.id, sponsor_name: payerReg.full_name, category: data.category, amount },
    ip,
  });

  await notify({
    email: data.email,
    subject: `Inscription initiée pour vous — ${event.title}`,
    body: `${payerReg.full_name} a enregistré votre participation (${CATEGORY_LABELS[data.category] || data.category}, ${formatMoney(amount)}) en tant que tiers payeur.\nLien personnel de suivi :`,
    link: `/register.html?event=${encodeURIComponent(event.slug)}#token=${guestToken}`,
  });

  return {
    id: res.insertId,
    full_name: data.full_name,
    email: data.email,
    institution: data.institution,
    category: data.category,
    amount,
    status: 'pending_payment',
  };
}

export async function sponsoredRegistrations(payerRegId) {
  const rows = await query(
    `SELECT id, full_name, email, institution, category, amount, status, badge_code, transaction_ref, paid_at, present, created_at
       FROM registrations
      WHERE sponsored_by_registration_id = ?
      ORDER BY id DESC`,
    [payerRegId],
  );
  if (!rows.length) return [];
  const ph = rows.map(() => '?').join(',');
  const docs = await query(
    `SELECT id, target_id, type, verification_code
       FROM generated_documents
      WHERE target_type = 'registration' AND target_id IN (${ph})`,
    rows.map((r) => r.id),
  );
  return rows.map((r) => ({
    ...r,
    amount: Number(r.amount),
    present: !!r.present,
    documents: docs
      .filter((d) => d.target_id === r.id)
      .map((d) => ({ type: d.type, verification_code: d.verification_code })),
  }));
}

// ---------------- Passerelle simulée SATIM / CIB / Dahabia ----------------

export async function gatewayAttempt(ref) {
  if (!/^TX-\d{8}-[A-Z0-9]{10}$/.test(ref)) throw badRequest('Référence invalide.');
  const row = await one(
    `SELECT p.transaction_ref, p.gateway, p.amount, p.status, p.created_at, e.title AS event_title, e.slug AS event_slug
       FROM payment_attempts p
       JOIN registrations r ON r.id = p.registration_id
       JOIN events e ON e.id = r.event_id
      WHERE p.transaction_ref = ?`,
    [ref],
  );
  if (!row) throw notFound('Transaction inconnue.');
  return row;
}

export function signWebhook(rawBody) {
  return createHmac('sha256', config().webhookSecret).update(rawBody).digest('hex');
}

function gatewayEventId(ref, status) {
  return `evt_${createHash('sha256').update(`${ref}:${status}`).digest('hex').slice(0, 32)}`;
}

export async function gatewayConfirm(ref, outcome) {
  const attempt = await gatewayAttempt(ref);
  if (attempt.status !== 'initiated') throw conflict('Cette transaction est déjà traitée.');
  if (outcome === 'timeout') return { delivered: false, message: 'La passerelle ne répond pas (simulation).' };
  const status = outcome === 'success' ? 'succeeded' : 'failed';
  const payload = {
    id: gatewayEventId(ref, status),
    type: `payment.${status}`,
    transaction_ref: ref,
    amount: attempt.amount,
    currency: 'DZD',
    gateway: attempt.gateway,
    failure_reason: status === 'failed' ? 'Transaction refusée par la banque émettrice (simulation)' : null,
    created: Math.floor(Date.now() / 1000),
  };
  return deliverWebhook(payload);
}

/** Rejoue le dernier webhook (démonstration de l'idempotence) */
export async function gatewayReplay(ref) {
  const row = await one('SELECT payload FROM webhook_events WHERE transaction_ref = ? ORDER BY id DESC LIMIT 1', [ref]);
  if (!row) throw notFound('Aucun webhook à rejouer pour cette transaction.');
  return deliverWebhook(JSON.parse(row.payload));
}

async function deliverWebhook(payload) {
  const raw = JSON.stringify(payload);
  const result = await handleWebhook(raw, signWebhook(raw));
  return { delivered: true, ...result };
}

/** Traitement IDEMPOTENT du webhook de confirmation */
export async function handleWebhook(rawBody, signature) {
  const expected = Buffer.from(signWebhook(rawBody));
  const given = Buffer.from(String(signature || ''));
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    throw new HttpError(401, 'Signature de webhook invalide.');
  }
  let payload;
  try { payload = JSON.parse(rawBody); } catch { throw badRequest('Payload invalide.'); }
  if (!payload?.id || !payload?.transaction_ref || !['payment.succeeded', 'payment.failed'].includes(payload.type)) {
    throw badRequest('Payload invalide.');
  }

  const outcome = await tx(async (conn) => {
    try {
      await exec(
        'INSERT INTO webhook_events (gateway_event_id, transaction_ref, payload, received_at) VALUES (?, ?, ?, ?)',
        [String(payload.id).slice(0, 64), String(payload.transaction_ref).slice(0, 40), rawBody, nowSql()],
        conn,
      );
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') return { duplicate: true };
      throw err;
    }
    const attempt = await one('SELECT * FROM payment_attempts WHERE transaction_ref = ? FOR UPDATE', [payload.transaction_ref], conn);
    if (!attempt) return { ignored: 'transaction inconnue' };
    const reg = await one('SELECT * FROM registrations WHERE id = ? FOR UPDATE', [attempt.registration_id], conn);
    if (attempt.status !== 'initiated' && attempt.status !== 'expired') return { ignored: 'transaction déjà finalisée', registrationStatus: reg.status };
    if (Number(payload.amount) !== Number(attempt.amount)) return { ignored: 'montant incohérent' };

    let targets = await query(
      `SELECT r.* FROM payment_attempt_items pai
         JOIN registrations r ON r.id = pai.registration_id
        WHERE pai.attempt_id = ? FOR UPDATE`,
      [attempt.id],
      conn,
    );
    if (!targets.length) targets = [reg];

    const now = nowSql();
    if (payload.type === 'payment.failed') {
      await exec(`UPDATE payment_attempts SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ?`,
        [String(payload.failure_reason || 'Refusé').slice(0, 200), now, attempt.id], conn);
      await audit({ eventId: reg.event_id, action: 'payment.failed', targetType: 'registration', targetId: reg.id, details: { ref: attempt.transaction_ref } }, conn);
      await notify({
        userId: reg.user_id, email: reg.email, subject: 'Paiement refusé — nouvelle tentative possible',
        body: `Votre tentative de paiement (${attempt.transaction_ref}) a échoué. Votre inscription reste enregistrée : vous pouvez réessayer depuis votre lien personnel.`,
      });
      return { paid: false, registrationId: reg.id, registrationStatus: reg.status };
    }

    const unpaidTargets = targets.filter((t) => t.status !== 'paid');
    if (!unpaidTargets.length) {
      await exec(`UPDATE payment_attempts SET status = 'refund_required', updated_at = ? WHERE id = ?`, [now, attempt.id], conn);
      await audit({ eventId: reg.event_id, action: 'payment.duplicate_refund', targetType: 'registration', targetId: reg.id, details: { ref: attempt.transaction_ref } }, conn);
      return { paid: true, registrationId: reg.id, registrationStatus: 'paid', refund: true };
    }

    await exec(`UPDATE payment_attempts SET status = 'succeeded', updated_at = ? WHERE id = ?`, [now, attempt.id], conn);
    for (const target of unpaidTargets) {
      await exec(`UPDATE registrations SET status = 'paid', transaction_ref = ?, paid_at = ? WHERE id = ?`,
        [attempt.transaction_ref, now, target.id], conn);
      await audit({ eventId: target.event_id, action: 'payment.succeeded', targetType: 'registration', targetId: target.id, details: { ref: attempt.transaction_ref, amount: target.amount, paid_by: reg.id } }, conn);
    }
    const primaryAfter = unpaidTargets.some((t) => t.id === reg.id) ? 'paid' : reg.status;
    return {
      paid: true,
      justPaid: true,
      registrationId: reg.id,
      registrationIds: unpaidTargets.map((t) => t.id),
      registrationStatus: primaryAfter,
    };
  });

  if (outcome.justPaid) {
    const ids = outcome.registrationIds || [outcome.registrationId];
    for (const rid of ids) {
      const docs = await issuePaymentDocuments(rid);
      const r = await one('SELECT * FROM registrations WHERE id = ?', [rid]);
      const event = await loadEvent(r.event_id);
      await notify({
        userId: r.user_id,
        email: r.email,
        subject: `Paiement confirmé — ${event.title}`,
        body: `Votre inscription (${formatMoney(r.amount)}) est confirmée et payée (réf. ${r.transaction_ref}).\nVotre reçu et votre badge nominatif sont joints à ce message et disponibles dans votre espace d'inscription.`,
        attachments: [
          { filename: 'recu.pdf', path: path.join(GENERATED_DIR, docs.receipt.stored_name) },
          { filename: 'badge.pdf', path: path.join(GENERATED_DIR, docs.badge.stored_name) },
        ],
      });
    }
  }
  return outcome;
}

/** IN-03 / IN-04 — Reçu et badge, générés une seule fois */
export async function issuePaymentDocuments(registrationId) {
  const reg = await one('SELECT * FROM registrations WHERE id = ?', [registrationId]);
  if (!reg || reg.status !== 'paid') throw conflict('Inscription non payée.');
  const event = await loadEvent(reg.event_id);
  const payment = await one(`SELECT * FROM payment_attempts WHERE transaction_ref = ?`, [reg.transaction_ref]);
  const booking = await one(
    `SELECT b.nights, o.residence_name, o.price_per_night, (b.nights * o.price_per_night) AS total_cost
       FROM accommodation_bookings b JOIN accommodation_offers o ON o.id = b.offer_id
      WHERE b.registration_id = ?`,
    [reg.id],
  );
  const receipt = await ensureDocument(
    { type: 'receipt', targetType: 'registration', targetId: reg.id, eventId: reg.event_id, holderName: reg.full_name },
    (code) => buildReceipt({ code, reg, event, payment: payment || { transaction_ref: reg.transaction_ref || 'GRATUIT', gateway: '—', amount: reg.amount }, booking }),
  );
  const badge = await ensureDocument(
    { type: 'badge', targetType: 'registration', targetId: reg.id, eventId: reg.event_id, holderName: reg.full_name, code: reg.badge_code },
    (code) => buildBadge({ code, reg, event }),
  );
  return { receipt, badge };
}

export function eventIsOver(event) {
  const today = new Date().toISOString().slice(0, 10);
  return event.status === 'closed' || (!!event.end_date && event.end_date < today);
}

/** IN-05 — Attestation de participation : uniquement après l'événement, uniquement pour les présents */
export async function issueAttestation(reg, event) {
  if (!eventIsOver(event)) throw conflict("L'attestation est délivrée après l'événement.");
  if (reg.status !== 'paid' || !reg.present) throw forbidden("L'attestation est réservée aux participants pointés présents.");
  return ensureDocument(
    { type: 'attestation', targetType: 'registration', targetId: reg.id, eventId: event.id, holderName: reg.full_name },
    (code) => buildAttestation({ code, reg, event }),
  );
}

/** D-03 / RG-11 — Délivre les 5 types d'attestations (participation, communication, évaluateur, comité d'organisation, bénévolat) */
export async function issueAllAttestations(event) {
  let count = 0;

  // 1) Participation (présents ou connectés en ligne uniquement)
  const regs = await query(`SELECT * FROM registrations WHERE event_id = ? AND status = 'paid' AND present = 1`, [event.id]);
  for (const reg of regs) {
    const existed = await one(`SELECT id FROM generated_documents WHERE type = 'attestation' AND target_type = 'registration' AND target_id = ?`, [reg.id]);
    await issueAttestation(reg, event);
    if (!existed) {
      count++;
      await notify({
        userId: reg.user_id, email: reg.email, subject: `Attestation de participation — ${event.title}`,
        body: "Votre attestation de participation est disponible dans votre espace d'inscription. Elle comporte un QR Code de vérification d'authenticité.",
      });
    }
  }

  // 2) Communication (auteurs d'une soumission acceptée et non retirée)
  const commSubs = await query(
    `SELECT s.id, s.number, s.title, s.submitter_id,
            COALESCE(pi.presenter_name, (SELECT sa.full_name FROM submission_authors sa WHERE sa.submission_id = s.id ORDER BY sa.position LIMIT 1)) AS presenter_name,
            (SELECT sa.affiliation FROM submission_authors sa WHERE sa.submission_id = s.id ORDER BY sa.position LIMIT 1) AS affiliation
       FROM submissions s
       LEFT JOIN program_items pi ON pi.submission_id = s.id
      WHERE s.event_id = ? AND s.status = 'accepted'`,
    [event.id],
  );
  for (const sub of commSubs) {
    const existed = await one(`SELECT id FROM generated_documents WHERE type = 'comm_attestation' AND target_type = 'submission' AND target_id = ?`, [sub.id]);
    await ensureDocument(
      { type: 'comm_attestation', targetType: 'submission', targetId: sub.id, eventId: event.id, holderName: sub.presenter_name },
      (code) => buildRoleAttestation({ code, event, holderName: sub.presenter_name, affiliation: sub.affiliation || '', kind: 'comm_attestation', title: sub.title, extra: sub.number }),
    );
    if (!existed) {
      count++;
      await notifyUser(sub.submitter_id, `Attestation de communication — ${event.title}`,
        `Votre attestation de communication pour « ${sub.title} » (${sub.number}) est disponible avec QR Code de vérification.`,
        `/app.html#/submissions/${sub.id}`);
    }
  }

  // 3) Évaluateurs (ayant rendu TOUTES leurs évaluations actives)
  const reviewers = await query(
    `SELECT cm.id AS cm_id, cm.user_id, cm.affiliation, u.full_name,
            (SELECT COUNT(*) FROM review_assignments ra JOIN submissions s ON s.id = ra.submission_id
              WHERE ra.reviewer_id = cm.user_id AND s.event_id = cm.event_id AND ra.status <> 'coi_declined') AS total_assign,
            (SELECT COUNT(*) FROM review_assignments ra JOIN submissions s ON s.id = ra.submission_id
              WHERE ra.reviewer_id = cm.user_id AND s.event_id = cm.event_id AND ra.status = 'assigned') AS pending_assign
       FROM committee_members cm JOIN users u ON u.id = cm.user_id
      WHERE cm.event_id = ? AND cm.committee = 'scientific' AND cm.role = 'reviewer'`,
    [event.id],
  );
  for (const rv of reviewers) {
    if (Number(rv.total_assign) === 0 || Number(rv.pending_assign) > 0) continue;
    const existed = await one(`SELECT id FROM generated_documents WHERE type = 'reviewer_attestation' AND target_type = 'committee' AND target_id = ?`, [rv.cm_id]);
    await ensureDocument(
      { type: 'reviewer_attestation', targetType: 'committee', targetId: rv.cm_id, eventId: event.id, holderName: rv.full_name },
      (code) => buildRoleAttestation({ code, event, holderName: rv.full_name, affiliation: rv.affiliation, kind: 'reviewer_attestation', extra: `${rv.total_assign} évaluation(s) rendue(s)` }),
    );
    if (!existed) {
      count++;
      await notifyUser(rv.user_id, `Attestation d'évaluateur — ${event.title}`,
        `Merci pour vos ${rv.total_assign} évaluation(s). Votre attestation d'évaluateur est disponible.`,
        '/app.html#/reviews');
    }
  }

  // 4 & 5) Comité d'organisation et Bénévoles (RG-11)
  const orgMembers = await query(
    `SELECT cm.id AS cm_id, cm.user_id, cm.role, cm.affiliation, u.full_name
       FROM committee_members cm JOIN users u ON u.id = cm.user_id
      WHERE cm.event_id = ? AND cm.committee = 'organization'`,
    [event.id],
  );
  for (const m of orgMembers) {
    const type = m.role === 'volunteer' ? 'volunteer_attestation' : 'org_attestation';
    const existed = await one(`SELECT id FROM generated_documents WHERE type = ? AND target_type = 'committee' AND target_id = ?`, [type, m.cm_id]);
    await ensureDocument(
      { type, targetType: 'committee', targetId: m.cm_id, eventId: event.id, holderName: m.full_name },
      (code) => buildRoleAttestation({ code, event, holderName: m.full_name, affiliation: m.affiliation, kind: type, extra: COMMITTEE_ROLE_LABELS[m.role] || m.role }),
    );
    if (!existed) {
      count++;
      await notifyUser(m.user_id, `${type === 'volunteer_attestation' ? 'Attestation de bénévolat' : "Attestation de membre du comité d'organisation"} — ${event.title}`,
        `Votre attestation (${COMMITTEE_ROLE_LABELS[m.role] || m.role}) est disponible avec QR Code de vérification.`,
        `/app.html#/events/${event.id}`);
    }
  }

  return count;
}

/** IN-04 — Pointage à l'entrée par scan du badge */
export async function checkIn(code, user, accessCheck, ip) {
  const reg = await one(
    `SELECT r.*, e.title AS event_title FROM registrations r JOIN events e ON e.id = r.event_id WHERE r.badge_code = ?`,
    [code],
  );
  if (!reg) return { valid: false, message: 'Badge inconnu : aucune inscription ne correspond.' };
  await accessCheck(reg.event_id);
  const base = {
    registration: {
      full_name: reg.full_name, institution: reg.institution, category: reg.category,
      category_label: CATEGORY_LABELS[reg.category], attendance_mode: reg.attendance_mode,
      status: reg.status, event_title: reg.event_title,
      amount: reg.amount, transaction_ref: reg.transaction_ref,
    },
  };
  if (reg.status !== 'paid') {
    return { ...base, valid: false, message: "Inscription NON payée : accès refusé, orienter vers l'accueil." };
  }
  if (reg.present) {
    return { ...base, valid: true, alreadyCheckedIn: true, checked_in_at: reg.checked_in_at, message: 'Déjà pointé(e).' };
  }
  const now = nowSql();
  const res = await exec(
    'UPDATE registrations SET present = 1, checked_in_at = ?, checked_in_by = ? WHERE id = ? AND present = 0',
    [now, user.id, reg.id],
  );
  if (res.affectedRows === 1) {
    await audit({ eventId: reg.event_id, actorId: user.id, action: 'registration.checked_in', targetType: 'registration', targetId: reg.id, ip });
  }
  return { ...base, valid: true, alreadyCheckedIn: false, checked_in_at: now, message: 'Inscription et paiement confirmés. Présence enregistrée.' };
}

/** IN-04 / RG-16 — Connexion par lien personnel en ligne vaut pointage */
export async function checkInOnline(reg, ip) {
  const event = await loadEvent(reg.event_id);
  if (reg.status !== 'paid') throw forbidden('Inscription non payée.');
  if (reg.attendance_mode !== 'online' && !['hybrid', 'online'].includes(event.format)) {
    throw badRequest('Le pointage en ligne concerne les participants inscrits en ligne.');
  }
  const now = nowSql();
  if (!reg.present) {
    await exec('UPDATE registrations SET present = 1, checked_in_at = ? WHERE id = ? AND present = 0', [now, reg.id]);
    await audit({ eventId: reg.event_id, actorId: reg.user_id, action: 'registration.checked_in_online', targetType: 'registration', targetId: reg.id, ip });
  }
  const sessions = await query(
    `SELECT title, day, start_time, end_time, visio_url FROM program_sessions WHERE event_id = ? AND visio_url IS NOT NULL ORDER BY day, start_time`,
    [reg.event_id],
  );
  return { present: true, checked_in_at: reg.checked_in_at || now, sessions };
}

/** IN-06 — Réservation d'hébergement avec respect strict du quota (verrou sur l'offre) */
export async function bookAccommodation(reg, offerId, nights, ip) {
  return tx(async (conn) => {
    const lockedReg = await one('SELECT id, status, amount FROM registrations WHERE id = ? FOR UPDATE', [reg.id], conn);
    if (!lockedReg) throw notFound('Inscription introuvable.');
    const offer = await one('SELECT * FROM accommodation_offers WHERE id = ? AND event_id = ? FOR UPDATE', [offerId, reg.event_id], conn);
    if (!offer) throw notFound('Offre introuvable.');
    const existing = await one('SELECT id FROM accommodation_bookings WHERE registration_id = ?', [reg.id], conn);
    if (existing) throw conflict('Un hébergement est déjà réservé pour cette inscription.');
    const { taken } = await one('SELECT COUNT(*) AS taken FROM accommodation_bookings WHERE offer_id = ?', [offer.id], conn);
    if (Number(taken) >= offer.total_places) throw conflict('Plus aucune place disponible dans cette résidence.');
    const now = nowSql();
    await exec(
      'INSERT INTO accommodation_bookings (offer_id, registration_id, nights, created_at) VALUES (?, ?, ?, ?)',
      [offer.id, reg.id, nights, now],
      conn,
    );
    const totalCost = nights * Number(offer.price_per_night);
    let addedToInvoice = false;
    let newAmount = Number(lockedReg.amount);
    if (lockedReg.status === 'pending_payment' && totalCost > 0) {
      await exec(
        `UPDATE payment_attempts SET status = 'expired', failure_reason = 'Montant mis à jour (hébergement ajouté)', updated_at = ?
          WHERE registration_id = ? AND status = 'initiated'`,
        [now, reg.id],
        conn,
      );
      newAmount += totalCost;
      await exec('UPDATE registrations SET amount = ? WHERE id = ?', [newAmount, reg.id], conn);
      addedToInvoice = true;
    }
    await audit({ eventId: reg.event_id, action: 'accommodation.booked', targetType: 'registration', targetId: reg.id, details: { offer: offer.id, nights, totalCost, addedToInvoice }, ip }, conn);
    return {
      residence_name: offer.residence_name,
      nights,
      price_per_night: Number(offer.price_per_night),
      total_cost: totalCost,
      added_to_invoice: addedToInvoice,
      registration_amount: newAmount,
      remaining: offer.total_places - Number(taken) - 1,
    };
  });
}

export async function accommodationOffers(eventId) {
  return query(
    `SELECT o.id, o.residence_name, o.total_places, o.price_per_night,
            o.total_places - (SELECT COUNT(*) FROM accommodation_bookings b WHERE b.offer_id = o.id) AS remaining
       FROM accommodation_offers o WHERE o.event_id = ? ORDER BY o.id`,
    [eventId],
  );
}
