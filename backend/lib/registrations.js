import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { config } from './config.js';
import { exec, nowSql, one, query, toSqlDateTime, tx } from './db.js';
import { randomCode, randomToken, sha256 } from './tokens.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from './errors.js';
import { buildAttestation, buildBadge, buildReceipt, ensureDocument } from './documents.js';
import { GENERATED_DIR } from './storage.js';
import { CATEGORY_LABELS, formatMoney } from './labels.js';
import { loadEvent } from './rbac.js';

const ATTEMPT_TTL_MIN = 30;

export function eventOpenForRegistration(event) {
  if (event.status !== 'validated') return false;
  const today = new Date().toISOString().slice(0, 10);
  return !event.end_date || event.end_date >= today;
}

/** IN-01 — Inscription. Le tarif est TOUJOURS recalculé côté serveur depuis la catégorie. */
export async function createRegistration(event, data, userId, ip) {
  if (!eventOpenForRegistration(event)) throw conflict('Les inscriptions ne sont pas ouvertes pour cet événement.');
  const fee = await one('SELECT amount FROM event_fees WHERE event_id = ? AND category = ?', [event.id, data.category]);
  if (!fee) throw badRequest("Catégorie non proposée pour cet événement.");

  const existing = await one('SELECT id, status FROM registrations WHERE event_id = ? AND email = ?', [event.id, data.email]);
  if (existing) {
    // Pas de doublon : un lien de reprise est envoyé UNIQUEMENT à l'adresse inscrite
    // (le lien d'origine reste valable ; celui qui ne possède pas la boîte mail n'obtient rien)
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

  const token = randomToken(32);
  const badgeCode = randomCode(20);
  const res = await exec(
    `INSERT INTO registrations (event_id, user_id, category, full_name, email, phone, institution, amount,
                                status, access_token_hash, badge_code, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_payment', ?, ?, ?)`,
    [event.id, userId, data.category, data.full_name, data.email, data.phone, data.institution,
      fee.amount, sha256(token), badgeCode, nowSql()],
  );
  await audit({ eventId: event.id, actorId: userId, action: 'registration.created', targetType: 'registration', targetId: res.insertId, details: { category: data.category, amount: fee.amount }, ip });
  await notify({
    userId,
    email: data.email,
    subject: `Inscription enregistrée — ${event.title}`,
    body: `Votre inscription (${CATEGORY_LABELS[data.category]}, ${formatMoney(fee.amount)}) est enregistrée et en attente de paiement.\nConservez ce lien personnel pour suivre votre dossier :`,
    link: `/register.html?event=${encodeURIComponent(event.slug)}#token=${token}`,
  });
  return { token, amount: fee.amount, category: data.category };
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

async function expireStaleAttempts(registrationId = null) {
  const limit = toSqlDateTime(Date.now() - ATTEMPT_TTL_MIN * 60000);
  await exec(
    `UPDATE payment_attempts SET status = 'expired', failure_reason = 'Aucune réponse de la passerelle', updated_at = ?
      WHERE status = 'initiated' AND created_at < ? AND (? IS NULL OR registration_id = ?)`,
    [nowSql(), limit, registrationId, registrationId],
  );
}

/** IN-02 — Nouvel essai de paiement (même inscription : jamais de doublon d'inscription) */
export async function initPayment(reg, gateway, ip) {
  if (reg.status === 'paid') throw conflict('Cette inscription est déjà payée.');
  if (reg.status === 'cancelled') throw conflict('Inscription annulée.');
  const event = await loadEvent(reg.event_id);
  if (!eventOpenForRegistration(event)) throw conflict('Les paiements sont clos pour cet événement.');
  await expireStaleAttempts(reg.id);
  const ref = `TX-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomCode(10)}`;
  const now = nowSql();
  await exec(
    `INSERT INTO payment_attempts (registration_id, transaction_ref, gateway, amount, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'initiated', ?, ?)`,
    [reg.id, ref, gateway, reg.amount, now, now],
  );
  await audit({ eventId: reg.event_id, action: 'payment.initiated', targetType: 'registration', targetId: reg.id, details: { ref, gateway }, ip });
  return { transaction_ref: ref, gateway_url: `/pay.html#ref=${ref}` };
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

/**
 * Le client « paie » sur la page de la passerelle simulée.
 *  - success / failure : la passerelle émet un webhook signé (HMAC-SHA256) ;
 *  - timeout : la passerelle ne répond pas → l'inscription reste « en attente », le paiement peut être relancé.
 * Aucune donnée de carte n'est reçue ni stockée.
 */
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

/**
 * Traitement IDEMPOTENT du webhook de confirmation :
 *  - signature HMAC vérifiée en temps constant ;
 *  - UNIQUE(gateway_event_id) : un même événement n'est jamais traité deux fois ;
 *  - verrous FOR UPDATE : une inscription ne peut être payée qu'une fois, même si deux
 *    tentatives réussissent en parallèle (la seconde est marquée « refund_required »).
 */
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

    const now = nowSql();
    if (payload.type === 'payment.failed') {
      await exec(`UPDATE payment_attempts SET status = 'failed', failure_reason = ?, updated_at = ? WHERE id = ?`,
        [String(payload.failure_reason || 'Refusé').slice(0, 200), now, attempt.id], conn);
      await audit({ eventId: reg.event_id, action: 'payment.failed', targetType: 'registration', targetId: reg.id, details: { ref: attempt.transaction_ref } }, conn);
      return { paid: false, registrationId: reg.id, registrationStatus: reg.status };
    }
    if (reg.status === 'paid') {
      await exec(`UPDATE payment_attempts SET status = 'refund_required', updated_at = ? WHERE id = ?`, [now, attempt.id], conn);
      await audit({ eventId: reg.event_id, action: 'payment.duplicate_refund', targetType: 'registration', targetId: reg.id, details: { ref: attempt.transaction_ref } }, conn);
      return { paid: true, registrationId: reg.id, registrationStatus: 'paid', refund: true };
    }
    await exec(`UPDATE payment_attempts SET status = 'succeeded', updated_at = ? WHERE id = ?`, [now, attempt.id], conn);
    await exec(`UPDATE registrations SET status = 'paid', transaction_ref = ?, paid_at = ? WHERE id = ?`,
      [attempt.transaction_ref, now, reg.id], conn);
    await audit({ eventId: reg.event_id, action: 'payment.succeeded', targetType: 'registration', targetId: reg.id, details: { ref: attempt.transaction_ref, amount: attempt.amount } }, conn);
    return { paid: true, justPaid: true, registrationId: reg.id, registrationStatus: 'paid' };
  });

  if (outcome.justPaid) {
    const docs = await issuePaymentDocuments(outcome.registrationId);
    const reg = await one('SELECT * FROM registrations WHERE id = ?', [outcome.registrationId]);
    const event = await loadEvent(reg.event_id);
    await notify({
      userId: reg.user_id,
      email: reg.email,
      subject: `Paiement confirmé — ${event.title}`,
      body: `Votre paiement de ${formatMoney(reg.amount)} est confirmé (réf. ${reg.transaction_ref}).\nVotre reçu et votre badge nominatif sont joints à ce message et disponibles dans votre espace d'inscription.`,
      attachments: [
        { filename: 'recu.pdf', path: path.join(GENERATED_DIR, docs.receipt.stored_name) },
        { filename: 'badge.pdf', path: path.join(GENERATED_DIR, docs.badge.stored_name) },
      ],
    });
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
    (code) => buildReceipt({ code, reg, event, payment, booking }),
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

/** IN-05 — Attestation : uniquement après l'événement, uniquement pour les présents */
export async function issueAttestation(reg, event) {
  if (!eventIsOver(event)) throw conflict("L'attestation est délivrée après l'événement.");
  if (reg.status !== 'paid' || !reg.present) throw forbidden("L'attestation est réservée aux participants pointés présents.");
  return ensureDocument(
    { type: 'attestation', targetType: 'registration', targetId: reg.id, eventId: event.id, holderName: reg.full_name },
    (code) => buildAttestation({ code, reg, event }),
  );
}

export async function issueAllAttestations(event) {
  const regs = await query(`SELECT * FROM registrations WHERE event_id = ? AND status = 'paid' AND present = 1`, [event.id]);
  let count = 0;
  for (const reg of regs) {
    const existed = await one(`SELECT id FROM generated_documents WHERE type = 'attestation' AND target_type = 'registration' AND target_id = ?`, [reg.id]);
    await issueAttestation(reg, event);
    if (!existed) {
      count++;
      await notify({
        userId: reg.user_id,
        email: reg.email,
        subject: `Attestation de participation — ${event.title}`,
        body: "Votre attestation de participation est disponible dans votre espace d'inscription. Elle comporte un QR Code de vérification d'authenticité.",
      });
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
      category_label: CATEGORY_LABELS[reg.category], status: reg.status, event_title: reg.event_title,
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

/** IN-07 — Réservation d'hébergement avec respect strict du quota (verrou sur l'offre) */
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

export { expireStaleAttempts };
