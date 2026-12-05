import { exec, nowSql, one, placeholders, query, tx } from './db.js';
import { audit, eventLog } from './audit.js';
import { notify, notifyUser } from './notify.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { checkEventComplete, checkEventDatesOrder } from './validation.js';
import { canCreateEvent, loadEvent, validationCircuit } from './rbac.js';
import { eventTimeline, closureTimeline } from './timeline.js';
import { cached, invalidatePublic } from './cache.js';
import { checkAvailability, release, reserve } from './mocks/r13.js';
import { randomCode } from './tokens.js';
import { accommodationOffers } from './registrations.js';
import { eventTypeLabel, formatMoney } from './labels.js';

const EDITABLE_ALWAYS = ['title_en', 'cover_image', 'description', 'description_en', 'submission_format'];
// Champs modifiables par l'organisateur même après validation (hors type/entité/budget alloué/code budgétaire)
const EDITABLE_POST_VAL = [
  'custom_type', 'is_competition', 'competition_prizes', 'competition_rules', 'partner_universities',
  'title', 'title_en', 'cover_image', 'description', 'description_en', 'objectives',
  'format', 'start_date', 'end_date', 'location', 'room_code', 'max_capacity',
  'estimated_budget', 'actual_expenses', 'budget_breakdown', 'cfp_open_date', 'cfp_deadline',
  'review_deadline', 'author_reg_deadline', 'submission_format', 'reviewers_per_submission',
];
const DEFAULT_CRITERIA = [
  { label: 'Originalité', weight: 30 },
  { label: 'Qualité scientifique et méthodologie', weight: 40 },
  { label: 'Clarté de la rédaction', weight: 20 },
  { label: 'Pertinence par rapport aux thèmes', weight: 10 },
];

function slugify(title) {
  const base = String(title).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70);
  return `${base || 'evenement'}-${randomCode(5).toLowerCase()}`;
}

function defaultAuthorRegDeadline(startDate) {
  if (!startDate) return null;
  const ms = Date.parse(`${startDate}T00:00:00Z`) - 15 * 86400000;
  return new Date(ms).toISOString().slice(0, 10);
}

async function eventChildren(eventId, conn = null) {
  const [themes, fees, criteria] = await Promise.all([
    query('SELECT id, title, title_en FROM themes WHERE event_id = ? ORDER BY position, id', [eventId], conn),
    query('SELECT category, amount, amount_online FROM event_fees WHERE event_id = ?', [eventId], conn),
    query('SELECT id, label, weight FROM review_criteria WHERE event_id = ? ORDER BY position, id', [eventId], conn),
  ]);
  return { themes, fees, criteria };
}

/** Contrôles RG-03 (calendrier universitaire) et RG-15 (chevauchement faculté) */
export async function checkEventWarnings(ev) {
  if (!ev?.start_date || !ev?.end_date) return { calendar: [], overlaps: [] };
  const [calendar, overlaps] = await Promise.all([
    query(
      `SELECT id, title, kind, start_date, end_date FROM university_calendar
        WHERE start_date <= ? AND end_date >= ? ORDER BY start_date`,
      [ev.end_date, ev.start_date],
    ),
    ['national', 'international'].includes(ev.scope) && ev.entity_faculty_id
      ? query(
        `SELECT e.id, e.title, e.type, e.start_date, e.end_date, en.name AS entity_name
           FROM events e JOIN entities en ON en.id = e.entity_id
          WHERE e.id <> ? AND en.faculty_id = ?
            AND e.scope IN ('national','international')
            AND e.status IN ('submitted','n1_approved','n2_approved','validated')
            AND e.start_date <= ? AND e.end_date >= ?`,
        [ev.id, ev.entity_faculty_id, ev.end_date, ev.start_date],
      )
      : [],
  ]);
  return { calendar, overlaps };
}

/** EV-01 — Création / sauvegarde du brouillon (sauvegarde automatique côté client) */
export async function saveEvent(user, eventId, data, access, ip) {
  let event = null;
  if (eventId) {
    event = await loadEvent(eventId);
    if (!event) throw notFound('Événement introuvable.');
    if (!access?.manage && !access?.editPublic) throw forbidden();
  } else if (!canCreateEvent(user)) {
    throw forbidden("Seuls les enseignants (A2), chefs de département (N1) et directeurs de laboratoire (N4) peuvent proposer un événement.");
  }

  const publicEditorOnly = Boolean(event && !access?.manage && access?.editPublic);
  const lockedStatus = event && !publicEditorOnly && ['submitted', 'n1_approved', 'n2_approved'].includes(event.status);
  if (lockedStatus) throw conflict('Le dossier est en cours de validation : modification impossible.');
  if (event?.status === 'closed') throw conflict('Événement clôturé.');
  const postValidation = publicEditorOnly || event?.status === 'validated';

  const typeRow = await one('SELECT code, scope, min_lead_days, is_active FROM event_types WHERE code = ?', [data.type]);
  if (!typeRow || !typeRow.is_active) throw badRequest("Type d'événement inconnu ou désactivé par le rectorat (RG-02).");

  if (data.entity_id) {
    const ent = await one('SELECT id FROM entities WHERE id = ?', [data.entity_id]);
    if (!ent) throw badRequest('Entité organisatrice inconnue.');
  }

  const computedAuthorDeadline = data.author_reg_deadline ?? (data.start_date ? defaultAuthorRegDeadline(data.start_date) : undefined);
  const resolvedScope = data.type === 'autre' && data.scope ? data.scope : typeRow.scope;

  const fields = {
    type: data.type,
    custom_type: data.type === 'autre' ? (data.custom_type ?? null) : null,
    scope: resolvedScope,
    format: data.format,
    is_competition: data.is_competition === undefined ? undefined : (data.is_competition ? 1 : 0),
    competition_prizes: data.competition_prizes,
    competition_rules: data.competition_rules,
    partner_universities: data.partner_universities,
    title: data.title,
    title_en: data.title_en,
    cover_image: data.cover_image,
    description: data.description,
    description_en: data.description_en,
    objectives: data.objectives,
    entity_id: data.entity_id ?? user.entity_id,
    start_date: data.start_date,
    end_date: data.end_date,
    location: data.location,
    room_code: data.room_code,
    max_capacity: data.max_capacity,
    estimated_budget: data.estimated_budget,
    actual_expenses: data.actual_expenses,
    budget_breakdown: data.budget_breakdown ? JSON.stringify(data.budget_breakdown) : undefined,
    cfp_open_date: data.cfp_open_date,
    cfp_deadline: data.cfp_deadline,
    review_deadline: data.review_deadline,
    author_reg_deadline: computedAuthorDeadline,
    submission_format: data.submission_format,
    reviewers_per_submission: data.reviewers_per_submission,
  };
  const allowed = publicEditorOnly ? EDITABLE_ALWAYS : postValidation ? EDITABLE_POST_VAL : Object.keys(fields);
  const entries = Object.entries(fields).filter(([k, v]) => allowed.includes(k) && v !== undefined);
  if (!event && !fields.entity_id) throw badRequest("L'entité organisatrice est obligatoire.");

  if (!publicEditorOnly && postValidation) {
    const mergedDates = {
      start_date: fields.start_date !== undefined ? fields.start_date : event.start_date,
      end_date: fields.end_date !== undefined ? fields.end_date : event.end_date,
      cfp_open_date: fields.cfp_open_date !== undefined ? fields.cfp_open_date : event.cfp_open_date,
      cfp_deadline: fields.cfp_deadline !== undefined ? fields.cfp_deadline : event.cfp_deadline,
      review_deadline: fields.review_deadline !== undefined ? fields.review_deadline : event.review_deadline,
    };
    const dateErrs = checkEventDatesOrder(mergedDates);
    if (dateErrs.length) throw badRequest('Dates ou échéances incohérentes.', dateErrs);
  }

  let roomWarning = null;
  const id = await tx(async (conn) => {
    let evId = eventId;
    if (!event) {
      const cols = entries.map(([k]) => k);
      const res = await exec(
        `INSERT INTO events (slug, organizer_id, status, ${cols.join(', ')}) VALUES (?, ?, 'draft', ${placeholders(cols)})`,
        [slugify(data.title), user.id, ...entries.map(([, v]) => v ?? null)],
        conn,
      );
      evId = res.insertId;
      await audit({ eventId: evId, actorId: user.id, action: 'event.created', targetType: 'event', targetId: evId, ip }, conn);
      if (!data.criteria?.length) {
        for (const [i, c] of DEFAULT_CRITERIA.entries()) {
          await exec('INSERT INTO review_criteria (event_id, label, weight, position) VALUES (?, ?, ?, ?)', [evId, c.label, c.weight, i], conn);
        }
      }
    } else if (entries.length) {
      await exec(
        `UPDATE events SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`,
        [...entries.map(([, v]) => v ?? null), evId],
        conn,
      );
      if (postValidation) {
        await audit({ eventId: evId, actorId: user.id, action: 'event.updated', targetType: 'event', targetId: evId, ip }, conn);
      }
    }

    if (data.themes && !publicEditorOnly) await upsertThemes(evId, data.themes, conn);
    if (data.fees && !publicEditorOnly) {
      for (const cat of ['presenter', 'listener', 'student']) {
        const onlineFee = data.fees[`${cat}_online`] ?? null;
        await exec(
          `INSERT INTO event_fees (event_id, category, amount, amount_online) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE amount = VALUES(amount), amount_online = VALUES(amount_online)`,
          [evId, cat, data.fees[cat], onlineFee], conn,
        );
      }
    }
    if (data.criteria && !publicEditorOnly) await upsertCriteria(evId, data.criteria, conn);
    if (data.accommodation && !publicEditorOnly) await upsertAccommodation(evId, data.accommodation, conn);
    return evId;
  });

  const fresh = await loadEvent(id);
  const slotChanged = !publicEditorOnly && postValidation && event && (
    fresh.room_code !== event.room_code ||
    fresh.start_date !== event.start_date ||
    fresh.end_date !== event.end_date
  );
  if (slotChanged && event.room_reservation_ref) {
    await release(event.room_reservation_ref);
    await exec('UPDATE events SET room_reservation_ref = NULL WHERE id = ?', [id]);
    fresh.room_reservation_ref = null;
  }
  if (fresh.room_code && fresh.start_date && fresh.end_date) {
    const avail = await checkAvailability(fresh.room_code, fresh.start_date, fresh.end_date, fresh.room_reservation_ref);
    if (!avail.exists) roomWarning = 'Salle inconnue dans R13.';
    else if (!avail.available) roomWarning = `Salle déjà réservée (${avail.conflicts.map((c) => `${c.start_date} → ${c.end_date}`).join(', ')}).`;
    else if (postValidation && !fresh.room_reservation_ref) {
      const r = await reserve(fresh.room_code, fresh.start_date, fresh.end_date, fresh.title);
      if (r.ok) await exec('UPDATE events SET room_reservation_ref = ? WHERE id = ?', [r.reference, id]);
    }
  }
  const warnings = await checkEventWarnings(fresh);
  invalidatePublic();
  return { id, slug: fresh.slug, status: fresh.status, scope: fresh.scope, room_warning: roomWarning, warnings };
}

async function upsertThemes(eventId, themes, conn, { allowDelete = true } = {}) {
  const current = await query('SELECT id FROM themes WHERE event_id = ?', [eventId], conn);
  const keep = new Set();
  for (const [i, t] of themes.entries()) {
    if (t.id && current.some((c) => c.id === t.id)) {
      await exec('UPDATE themes SET title = ?, title_en = ?, position = ? WHERE id = ? AND event_id = ?', [t.title, t.title_en, i, t.id, eventId], conn);
      keep.add(t.id);
    } else {
      const r = await exec('INSERT INTO themes (event_id, title, title_en, position) VALUES (?, ?, ?, ?)', [eventId, t.title, t.title_en, i], conn);
      keep.add(r.insertId);
    }
  }
  if (!allowDelete) return;
  for (const c of current) {
    if (!keep.has(c.id)) {
      const used = await one('SELECT COUNT(*) AS n FROM submissions WHERE theme_id = ?', [c.id], conn);
      if (Number(used.n) > 0) throw conflict('Un thème possédant des soumissions ne peut pas être supprimé.');
      await exec('DELETE FROM themes WHERE id = ? AND event_id = ?', [c.id, eventId], conn);
    }
  }
}

async function upsertCriteria(eventId, criteria, conn) {
  const done = await one(
    `SELECT COUNT(*) AS n FROM review_assignments ra JOIN submissions s ON s.id = ra.submission_id
      WHERE s.event_id = ? AND ra.status = 'completed'`, [eventId], conn,
  );
  if (Number(done.n) > 0) throw conflict("Des évaluations sont déjà rendues : les critères ne peuvent plus être modifiés.");
  if (!criteria.length) throw badRequest("Au moins un critère d'évaluation est obligatoire.");
  await exec('DELETE FROM review_criteria WHERE event_id = ?', [eventId], conn);
  for (const [i, c] of criteria.entries()) {
    await exec('INSERT INTO review_criteria (event_id, label, weight, position) VALUES (?, ?, ?, ?)', [eventId, c.label, c.weight, i], conn);
  }
}

async function upsertAccommodation(eventId, offers, conn) {
  const current = await query(
    `SELECT o.id, o.total_places, (SELECT COUNT(*) FROM accommodation_bookings b WHERE b.offer_id = o.id) AS taken
       FROM accommodation_offers o WHERE o.event_id = ?`, [eventId], conn,
  );
  const keep = new Set();
  for (const o of offers) {
    const cur = o.id && current.find((c) => c.id === o.id);
    if (cur) {
      if (o.total_places < Number(cur.taken)) throw conflict(`Quota inférieur aux ${cur.taken} réservations existantes.`);
      await exec('UPDATE accommodation_offers SET residence_name = ?, total_places = ?, price_per_night = ? WHERE id = ?',
        [o.residence_name, o.total_places, o.price_per_night, o.id], conn);
      keep.add(o.id);
    } else {
      const r = await exec('INSERT INTO accommodation_offers (event_id, residence_name, total_places, price_per_night) VALUES (?, ?, ?, ?)',
        [eventId, o.residence_name, o.total_places, o.price_per_night], conn);
      keep.add(r.insertId);
    }
  }
  for (const c of current) {
    if (!keep.has(c.id)) {
      if (Number(c.taken) > 0) throw conflict('Une résidence avec des réservations ne peut pas être supprimée.');
      await exec('DELETE FROM accommodation_offers WHERE id = ?', [c.id], conn);
    }
  }
}

async function validatorsForLevel(level, event) {
  if (level === 'N1_N4') {
    return query(
      `SELECT u.id FROM users u JOIN entities en ON en.id = u.entity_id
        WHERE u.is_active = 1 AND ((u.role = 'N4' AND en.id = ?) OR (u.role = 'N1' AND (en.id = ? OR en.department_id = ?)))`,
      [event.entity_id, event.entity_department_id || event.entity_id, event.entity_department_id || 0],
    );
  }
  if (level === 'N2') {
    return query(
      `SELECT u.id FROM users u JOIN entities en ON en.id = u.entity_id
        WHERE u.role = 'N2' AND u.is_active = 1 AND (en.id = ? OR en.faculty_id = ?)`,
      [event.entity_faculty_id, event.entity_faculty_id],
    );
  }
  return query("SELECT id FROM users WHERE role = 'N3' AND is_active = 1");
}

/** W1 étape 1 — Soumission de la proposition (contrôle RG-14 et routage selon RG-02) */
export async function submitEvent(user, event, ip) {
  if (!['draft', 'returned'].includes(event.status)) throw conflict('Cette proposition a déjà été soumise.');
  const children = await eventChildren(event.id);
  const typeRow = await one('SELECT scope, min_lead_days, is_active FROM event_types WHERE code = ?', [event.type]);
  if (!typeRow || !typeRow.is_active) throw badRequest("Type d'événement invalide ou inactif (RG-02).");

  const errors = checkEventComplete(event, children, { minLeadDays: Number(typeRow.min_lead_days) });
  if (event.type === 'autre' && !event.custom_type) {
    errors.push({ field: 'custom_type', message: 'Veuillez préciser le type personnalisé pour « Autre ».' });
  }
  if (errors.length) throw badRequest('Proposition incomplète ou délai minimal non respecté.', errors);

  if (event.room_code) {
    const avail = await checkAvailability(event.room_code, event.start_date, event.end_date);
    if (!avail.available) throw conflict('La salle choisie est déjà réservée sur ces dates (R13). Choisissez-en une autre.');
  }

  const effectiveScope = event.type === 'autre' ? (event.scope || 'local') : typeRow.scope;
  const circuit = validationCircuit(effectiveScope, event.entity_type);
  const firstStep = circuit[0];
  const initialStatus = firstStep === 'N1_N4' ? 'submitted' : firstStep === 'N2' ? 'n1_approved' : 'n2_approved';
  const authorDeadline = event.author_reg_deadline || defaultAuthorRegDeadline(event.start_date);
  const now = nowSql();

  await exec(
    `UPDATE events SET status = ?, scope = ?, author_reg_deadline = COALESCE(author_reg_deadline, ?), submitted_at = ?, return_reason = NULL WHERE id = ?`,
    [initialStatus, effectiveScope, authorDeadline, now, event.id],
  );
  await audit({
    eventId: event.id, actorId: user.id, action: 'event.submitted', targetType: 'event', targetId: event.id,
    details: { estimated_budget: event.estimated_budget, circuit }, ip,
  });

  const stepDesc = firstStep === 'N1_N4' ? 'au département / laboratoire (N1/N4)' : firstStep === 'N2' ? 'à la faculté (N2)' : 'au rectorat (N3)';
  await notifyUser(user.id, `Accusé de réception — ${event.title}`,
    `Votre proposition « ${event.title} » a été reçue le ${now} (UTC) et transmise ${stepDesc} pour avis.`,
    `/app.html#/events/${event.id}`);
  for (const u of await validatorsForLevel(firstStep, event)) {
    await notifyUser(u.id, `Proposition à examiner — ${event.title}`,
      `Une nouvelle proposition (${eventTypeLabel(event)}, budget prévisionnel ${formatMoney(event.estimated_budget)}) attend votre avis motivé.`,
      `/app.html#/events/${event.id}`);
  }
  const warnings = await checkEventWarnings(await loadEvent(event.id));
  return { status: initialStatus, submitted_at: now, circuit, warnings };
}

/** EV-03 / W1 — Validation selon la portée (N1/N4 → N2 [→ N3]) */
export async function validateEvent(user, event, access, data, ip) {
  const level = access.validateN1 ? (user.role === 'N4' ? 'N4' : 'N1') : access.validateN2 ? 'N2' : access.validateN3 ? 'N3' : null;
  if (!level) throw forbidden("Vous n'êtes pas habilité à valider cette proposition à ce stade.");

  const circuit = validationCircuit(event.scope, event.entity_type);
  const isFinal = (level === 'N3') || (level === 'N2' && !circuit.includes('N3'));

  if (isFinal && data.decision === 'approved' && (data.allocated_budget == null || !data.budget_code)) {
    throw badRequest('Le budget alloué et le code budgétaire sont obligatoires pour la validation finale.', [
      ...(data.allocated_budget == null ? [{ field: 'allocated_budget', message: 'Budget alloué obligatoire.' }] : []),
      ...(!data.budget_code ? [{ field: 'budget_code', message: 'Code budgétaire obligatoire.' }] : []),
    ]);
  }
  const now = nowSql();
  let roomNote = '';
  const expectedStatus = ['N1', 'N4'].includes(level) ? 'submitted' : level === 'N2' ? 'n1_approved' : 'n2_approved';

  await tx(async (conn) => {
    const locked = await one('SELECT status FROM events WHERE id = ? FOR UPDATE', [event.id], conn);
    if (locked.status !== expectedStatus) throw conflict('Le statut du dossier a changé : rechargez la page.');
    await exec(
      `INSERT INTO event_validations (event_id, level, decision, opinion, resources, allocated_budget, budget_code, decided_by, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [event.id, level, data.decision, data.opinion, data.resources, isFinal ? data.allocated_budget : null,
        isFinal ? data.budget_code : null, user.id, now],
      conn,
    );
    if (data.decision === 'rejected') {
      await exec(`UPDATE events SET status = 'returned', return_reason = ? WHERE id = ?`, [data.opinion, event.id], conn);
    } else if (isFinal) {
      await exec(
        `UPDATE events SET status = 'validated', allocated_budget = ?, budget_code = ?, published_at = ?,
                resources_allocated = COALESCE(?, resources_allocated) WHERE id = ?`,
        [data.allocated_budget, data.budget_code, now, data.resources, event.id], conn,
      );
    } else if (['N1', 'N4'].includes(level)) {
      await exec(`UPDATE events SET status = 'n1_approved', resources_allocated = COALESCE(?, resources_allocated) WHERE id = ?`, [data.resources, event.id], conn);
    } else {
      await exec(`UPDATE events SET status = 'n2_approved', resources_allocated = COALESCE(?, resources_allocated) WHERE id = ?`, [data.resources, event.id], conn);
    }
    await audit({
      eventId: event.id, actorId: user.id, action: `event.${level.toLowerCase()}_${data.decision === 'approved' ? 'approved' : 'rejected'}`,
      targetType: 'event', targetId: event.id,
      details: { opinion: data.opinion, budget_code: data.budget_code, allocated_budget: data.allocated_budget }, ip,
    }, conn);
  });

  if (isFinal && data.decision === 'approved' && event.room_code && event.start_date) {
    const r = await reserve(event.room_code, event.start_date, event.end_date, event.title);
    if (r.ok) {
      await exec('UPDATE events SET room_reservation_ref = ? WHERE id = ?', [r.reference, event.id]);
    } else {
      await exec('UPDATE events SET room_code = NULL WHERE id = ?', [event.id]);
      roomNote = `\nAttention : la salle n'a pas pu être réservée (${r.reason}). Choisissez une autre salle.`;
    }
  }

  const link = `/app.html#/events/${event.id}`;
  if (data.decision === 'rejected') {
    const who = ['N1', 'N4'].includes(level) ? 'le département/laboratoire' : level === 'N2' ? 'la faculté' : 'le rectorat';
    await notifyUser(event.organizer_id, `Proposition renvoyée (${level}) — ${event.title}`,
      `Votre proposition est renvoyée par ${who} avec le motif suivant :\n${data.opinion}\nVous pouvez la corriger et la soumettre à nouveau.`, link);
  } else if (isFinal) {
    await notifyUser(event.organizer_id, `Événement validé et publié — ${event.title}`,
      `Validation finale (${level}) obtenue (budget alloué : ${formatMoney(data.allocated_budget)}, code budgétaire : ${data.budget_code}).` +
      `\nLa page publique est en ligne et l'appel à communications s'ouvrira aux dates prévues.${roomNote}`, link);
  } else if (['N1', 'N4'].includes(level)) {
    await notifyUser(event.organizer_id, `Avis favorable (${level}) — ${event.title}`, `Avis ${level} : ${data.opinion}\nLe dossier est transmis à la faculté (N2).`, link);
    for (const u of await validatorsForLevel('N2', event)) {
      await notifyUser(u.id, `Avis de la faculté requis — ${event.title}`, `Une proposition validée par ${level} attend votre avis (N2).`, link);
    }
  } else {
    await notifyUser(event.organizer_id, `Avis favorable de la faculté — ${event.title}`, `Avis N2 : ${data.opinion}\nLe dossier est transmis au rectorat (N3).`, link);
    for (const u of await validatorsForLevel('N3', event)) {
      await notifyUser(u.id, `Validation finale requise — ${event.title}`, 'Une proposition ayant reçu un avis favorable de la faculté attend la validation du budget et le code budgétaire.', link);
    }
  }
  invalidatePublic();
  return { level, decision: data.decision, final: isFinal };
}

/** Détail complet pour l'espace privé (filtré selon les droits) */
export async function eventDetail(event, access, user) {
  const children = await eventChildren(event.id);
  const [validations, committee, rooms, counts, accommodation, speakers, partners, surveyAgg, warnings] = await Promise.all([
    query(
      `SELECT v.level, v.decision, v.opinion, v.resources, v.allocated_budget, v.budget_code, v.decided_at, u.full_name AS decided_by
         FROM event_validations v JOIN users u ON u.id = v.decided_by WHERE v.event_id = ? ORDER BY v.decided_at`,
      [event.id],
    ),
    query(
      `SELECT cm.id, cm.committee, cm.role, cm.affiliation, COALESCE(cm.specialty, u.specialty) AS specialty,
              cm.is_external, cm.invited_at, cm.accepted_at, u.full_name, u.email, u.id AS user_id
         FROM committee_members cm JOIN users u ON u.id = cm.user_id WHERE cm.event_id = ? ORDER BY cm.committee, cm.role, u.full_name`,
      [event.id],
    ),
    event.room_code ? query('SELECT code, name, building, capacity FROM mock_r13_rooms WHERE code = ?', [event.room_code]) : [],
    one(
      `SELECT (SELECT COUNT(*) FROM submissions WHERE event_id = ?) AS submissions,
              (SELECT COUNT(*) FROM submissions WHERE event_id = ? AND status = 'accepted') AS accepted,
              (SELECT COUNT(*) FROM submissions WHERE event_id = ? AND status = 'accepted' AND has_final = 1) AS final_versions,
              (SELECT COUNT(*) FROM registrations WHERE event_id = ?) AS registrations,
              (SELECT COUNT(*) FROM registrations WHERE event_id = ? AND status = 'paid') AS paid,
              (SELECT COUNT(*) FROM registrations WHERE event_id = ? AND status = 'waitlisted') AS waitlisted,
              (SELECT COUNT(*) FROM registrations WHERE event_id = ? AND present = 1) AS present,
              (SELECT COUNT(*) FROM participant_requests WHERE event_id = ? AND status IN ('pending','ai_triaged')) AS pending_requests,
              (SELECT COUNT(*) FROM participant_requests WHERE event_id = ?) AS total_requests`,
      [event.id, event.id, event.id, event.id, event.id, event.id, event.id, event.id, event.id],
    ),
    accommodationOffers(event.id),
    query('SELECT * FROM invited_speakers WHERE event_id = ? ORDER BY id', [event.id]),
    query('SELECT * FROM event_partners WHERE event_id = ? ORDER BY kind, id', [event.id]),
    one('SELECT COUNT(*) AS count, ROUND(AVG(overall_rating), 2) AS avg_overall FROM event_surveys WHERE event_id = ?', [event.id]),
    checkEventWarnings(event),
  ]);
  const log = await eventLog(event.id);
  const chronological = [...log].reverse();
  const circuit = validationCircuit(event.scope || 'local', event.entity_type);
  const canSeeLog = access.manage || ['N1', 'N2', 'N3', 'N4'].includes(user.role) || access.chair;
  let breakdown;
  try { breakdown = event.budget_breakdown ? JSON.parse(event.budget_breakdown) : []; } catch { breakdown = []; }

  return {
    event: { ...event, budget_breakdown: breakdown, organizer_email: access.manage ? event.organizer_email : undefined },
    ...children,
    accommodation,
    speakers,
    partners,
    survey: { count: Number(surveyAgg?.count || 0), avg_overall: surveyAgg?.avg_overall != null ? Number(surveyAgg.avg_overall) : null },
    room: rooms[0] || null,
    validations,
    committee: committee.map((m) => ({ ...m, email: access.manage || access.chair ? m.email : undefined })),
    counts,
    circuit,
    warnings,
    timeline: eventTimeline(event, chronological, circuit),
    w4_timeline: closureTimeline(event, chronological, counts),
    log: canSeeLog ? log.slice(0, 200) : [],
    access,
  };
}

// ---------------- Page publique (EV-07, PR-04) ----------------

export async function publicEvent(slug) {
  return cached(`public:event:${slug}`, 30000, async () => {
    const ev = await one(
      `SELECT e.id, e.slug, e.type, e.custom_type, e.scope, e.format, e.is_competition, e.competition_prizes, e.competition_rules, e.partner_universities,
              e.title, e.title_en, e.cover_image, e.description, e.description_en, e.objectives,
              e.start_date, e.end_date, e.location, e.room_code, e.max_capacity, e.cfp_open_date, e.cfp_deadline,
              e.review_deadline, e.author_reg_deadline, e.submission_format, e.status, e.cancel_reason, e.published_at, e.asjp_doi, e.bib_reference,
              en.name AS entity_name, en.faculty_id, u.full_name AS organizer_name
         FROM events e JOIN entities en ON en.id = e.entity_id JOIN users u ON u.id = e.organizer_id
        WHERE e.slug = ? AND e.status IN ('validated','closed','postponed','cancelled')`,
      [slug],
    );
    if (!ev) return null;
    const [themes, fees, committee, sessions, items, speakers, partners, awards, surveyAgg, room] = await Promise.all([
      query('SELECT id, title, title_en FROM themes WHERE event_id = ? ORDER BY position, id', [ev.id]),
      query('SELECT category, amount, amount_online FROM event_fees WHERE event_id = ?', [ev.id]),
      query(
        `SELECT u.id AS user_id, u.full_name, cm.affiliation, cm.committee, cm.role FROM committee_members cm JOIN users u ON u.id = cm.user_id
          WHERE cm.event_id = ? ORDER BY cm.committee, cm.role = 'chair' DESC, u.full_name`, [ev.id],
      ),
      query('SELECT id, title, session_type, day, start_time, end_time, room, visio_url, chair_name FROM program_sessions WHERE event_id = ? ORDER BY day, start_time', [ev.id]),
      query(
        `SELECT pi.session_id, pi.submission_id, pi.speaker_id, pi.presenter_name, pi.delivery_mode, pi.start_time, pi.end_time,
                s.title AS sub_title, s.number AS sub_number, s.status AS sub_status, s.accepted_format,
                sp.talk_title AS speaker_title, sp.affiliation AS speaker_affiliation
           FROM program_items pi
           JOIN program_sessions ps ON ps.id = pi.session_id
           LEFT JOIN submissions s ON s.id = pi.submission_id
           LEFT JOIN invited_speakers sp ON sp.id = pi.speaker_id
          WHERE ps.event_id = ?
            AND ((pi.submission_id IS NOT NULL AND s.status = 'accepted') OR pi.speaker_id IS NOT NULL)
          ORDER BY pi.start_time`, [ev.id],
      ),
      query('SELECT id, full_name, affiliation, talk_title, delivery_mode FROM invited_speakers WHERE event_id = ? ORDER BY id', [ev.id]),
      query('SELECT id, name, kind, logo_url, website FROM event_partners WHERE event_id = ? ORDER BY kind, id', [ev.id]),
      query(
        `SELECT s.number, s.title, s.award,
                (SELECT sa.full_name FROM submission_authors sa WHERE sa.submission_id = s.id ORDER BY sa.is_corresponding DESC, sa.position LIMIT 1) AS author_name
           FROM submissions s WHERE s.event_id = ? AND s.status = 'accepted' AND s.award IS NOT NULL ORDER BY s.award`,
        [ev.id],
      ),
      one('SELECT COUNT(*) AS count, ROUND(AVG(overall_rating), 2) AS avg_overall FROM event_surveys WHERE event_id = ?', [ev.id]),
      ev.room_code ? one('SELECT name, building, capacity FROM mock_r13_rooms WHERE code = ?', [ev.room_code]) : null,
    ]);
    const { id, ...pub } = ev;
    delete pub.room_code;
    return {
      ...pub,
      _id: id,
      room,
      themes: themes.map(({ title, title_en, id: themeId }) => ({ id: themeId, title, title_en })),
      fees,
      committee,
      speakers,
      partners,
      awards,
      survey: { count: Number(surveyAgg?.count || 0), avg_overall: surveyAgg?.avg_overall != null ? Number(surveyAgg.avg_overall) : null },
      program: sessions.map((s) => ({
        title: s.title, session_type: s.session_type, day: s.day,
        start_time: s.start_time.slice(0, 5), end_time: s.end_time.slice(0, 5),
        room: s.room, visio_url: s.visio_url, chair_name: s.chair_name,
        items: items.filter((i) => i.session_id === s.id).map((i) => ({
          title: i.speaker_id ? i.speaker_title : i.sub_title,
          number: i.speaker_id ? 'INVITÉ' : i.sub_number,
          presenter_name: i.presenter_name,
          delivery_mode: i.delivery_mode,
          accepted_format: i.accepted_format,
          is_speaker: !!i.speaker_id,
          start_time: i.start_time.slice(0, 5),
          end_time: i.end_time.slice(0, 5),
        })),
      })),
    };
  });
}

export async function publicEventList() {
  return cached('public:list', 30000, () => query(
    `SELECT e.slug, e.type, e.custom_type, e.scope, e.format, e.is_competition, e.competition_prizes, e.partner_universities,
            e.title, e.title_en, e.cover_image, e.start_date, e.end_date, e.location,
            e.cfp_open_date, e.cfp_deadline, e.status, en.name AS entity_name, en.faculty_id
       FROM events e JOIN entities en ON en.id = e.entity_id
      WHERE e.status IN ('validated','closed','postponed')
      ORDER BY e.status = 'closed', e.start_date`,
  ));
}

export function cfpState(ev) {
  const now = nowSql();
  if (ev.status !== 'validated') return 'closed';
  if (!ev.cfp_open_date || now < ev.cfp_open_date) return 'upcoming';
  if (ev.cfp_deadline && now >= ev.cfp_deadline) return 'closed';
  return 'open';
}

function normKey(s) {
  return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

/** PR-01 / RG-04 / PR-04 — Programme avec contrôle des conflits de salle et de présentateur */
export async function saveProgram(event, sessions, user, ip) {
  const accepted = await query(`SELECT id, submitter_id FROM submissions WHERE event_id = ? AND status = 'accepted'`, [event.id]);
  const acceptedMap = new Map(accepted.map((a) => [a.id, a]));
  const speakers = await query('SELECT id FROM invited_speakers WHERE event_id = ?', [event.id]);
  const speakerIds = new Set(speakers.map((s) => s.id));
  const seenSubs = new Set();

  for (let i = 0; i < sessions.length; i++) {
    const s = sessions[i];
    if (s.end_time <= s.start_time) throw badRequest(`Session « ${s.title} » : l'heure de fin doit suivre l'heure de début.`);
    if (event.start_date && (s.day < event.start_date || s.day > event.end_date)) {
      throw badRequest(`Session « ${s.title} » : le jour doit être compris dans les dates de l'événement.`);
    }
    if (['hybrid', 'online'].includes(event.format) && !s.visio_url) {
      throw badRequest(`Session « ${s.title} » : un lien de visioconférence est requis pour un événement ${event.format === 'hybrid' ? 'hybride' : 'en ligne'} (RG-16).`);
    }
    for (let j = i + 1; j < sessions.length; j++) {
      const other = sessions[j];
      if (s.day === other.day && normKey(s.room) && normKey(s.room) === normKey(other.room) && overlaps(s.start_time, s.end_time, other.start_time, other.end_time)) {
        throw conflict(`Conflit de salle (RG-04 / PR-01) : « ${s.room} » est déjà occupée le ${s.day} entre ${other.start_time} et ${other.end_time}.`);
      }
    }
    for (const it of s.items) {
      if (it.submission_id) {
        if (!acceptedMap.has(it.submission_id)) throw badRequest('Seules les communications acceptées peuvent figurer au programme.');
        if (seenSubs.has(it.submission_id)) throw badRequest('Une communication ne peut figurer qu’une fois au programme.');
        seenSubs.add(it.submission_id);
      } else if (it.speaker_id) {
        if (!speakerIds.has(it.speaker_id)) throw badRequest('Conférencier invité inconnu pour cet événement.');
      }
      if (it.start_time < s.start_time || it.end_time > s.end_time || it.end_time <= it.start_time) {
        throw badRequest(`Horaires incohérents dans la session « ${s.title} ».`);
      }
    }
  }

  // PR-01 : un auteur/présentateur ne présente pas dans deux sessions/interventions simultanées
  const allItems = [];
  for (const s of sessions) {
    for (const it of s.items) allItems.push({ day: s.day, presenter: normKey(it.presenter_name), rawName: it.presenter_name, start: it.start_time, end: it.end_time });
  }
  for (let i = 0; i < allItems.length; i++) {
    for (let j = i + 1; j < allItems.length; j++) {
      const a = allItems[i];
      const b = allItems[j];
      if (a.day === b.day && a.presenter && a.presenter === b.presenter && overlaps(a.start, a.end, b.start, b.end)) {
        throw conflict(`Conflit de présentateur (PR-01) : ${a.rawName} ne peut pas intervenir simultanément le ${a.day}.`);
      }
    }
  }

  await tx(async (conn) => {
    await exec('DELETE FROM program_sessions WHERE event_id = ?', [event.id], conn);
    for (const s of sessions) {
      const r = await exec(
        'INSERT INTO program_sessions (event_id, title, session_type, day, start_time, end_time, room, visio_url, chair_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [event.id, s.title, s.session_type || 'oral', s.day, s.start_time, s.end_time, s.room, s.visio_url, s.chair_name], conn,
      );
      for (const it of s.items) {
        await exec(
          'INSERT INTO program_items (session_id, submission_id, speaker_id, presenter_name, delivery_mode, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [r.insertId, it.submission_id || null, it.speaker_id || null, it.presenter_name, it.delivery_mode || 'presential', it.start_time, it.end_time], conn,
        );
      }
    }
    await audit({ eventId: event.id, actorId: user.id, action: 'event.program_updated', targetType: 'event', targetId: event.id, details: { sessions: sessions.length }, ip }, conn);
  });

  // PR-04 / M5 : notifier les auteurs des communications programmées et les participants inscrits
  const notifiedUsers = new Set();
  for (const subId of seenSubs) {
    const uid = acceptedMap.get(subId)?.submitter_id;
    if (uid && !notifiedUsers.has(uid)) {
      notifiedUsers.add(uid);
      await notifyUser(uid, `Programme mis à jour — ${event.title}`,
        `Le programme de « ${event.title} » a été publié ou mis à jour. Consultez votre créneau sur la page publique.`,
        `/e/${encodeURIComponent(event.slug)}`);
    }
  }
  const regs = await query(`SELECT DISTINCT user_id, email FROM registrations WHERE event_id = ? AND status <> 'cancelled'`, [event.id]);
  for (const r of regs) {
    if (r.user_id && notifiedUsers.has(r.user_id)) continue;
    if (r.user_id) notifiedUsers.add(r.user_id);
    await notify({
      userId: r.user_id, email: r.email,
      subject: `Programme mis à jour — ${event.title}`,
      body: `Le programme de « ${event.title} » a été publié ou mis à jour : /e/${encodeURIComponent(event.slug)}`,
    });
  }
  invalidatePublic();
  return { sessions: sessions.length };
}

export async function programForEditor(eventId) {
  const sessions = await query('SELECT * FROM program_sessions WHERE event_id = ? ORDER BY day, start_time', [eventId]);
  const items = await query(
    `SELECT pi.* FROM program_items pi JOIN program_sessions ps ON ps.id = pi.session_id WHERE ps.event_id = ? ORDER BY pi.start_time`, [eventId],
  );
  const accepted = await query(
    `SELECT s.id, s.number, s.title, s.accepted_format,
            (SELECT full_name FROM submission_authors sa WHERE sa.submission_id = s.id ORDER BY sa.is_corresponding DESC, sa.position LIMIT 1) AS first_author
       FROM submissions s WHERE s.event_id = ? AND s.status = 'accepted' ORDER BY s.number`, [eventId],
  );
  const speakers = await query('SELECT id, full_name, affiliation, talk_title, delivery_mode FROM invited_speakers WHERE event_id = ? ORDER BY id', [eventId]);
  return {
    sessions: sessions.map((s) => ({
      title: s.title, session_type: s.session_type, day: s.day,
      start_time: s.start_time.slice(0, 5), end_time: s.end_time.slice(0, 5),
      room: s.room, visio_url: s.visio_url, chair_name: s.chair_name,
      items: items.filter((i) => i.session_id === s.id).map((i) => ({
        submission_id: i.submission_id, speaker_id: i.speaker_id, presenter_name: i.presenter_name,
        delivery_mode: i.delivery_mode,
        start_time: i.start_time.slice(0, 5), end_time: i.end_time.slice(0, 5),
      })),
    })),
    accepted,
    speakers,
  };
}

/** Statistiques (IN-06, PO-04, TB-01) */
export async function eventStats(eventId) {
  const byCategory = await query(
    `SELECT category, COUNT(*) AS total, SUM(status = 'paid') AS paid, SUM(present = 1) AS present,
            SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END) AS amount
       FROM registrations WHERE event_id = ? GROUP BY category`, [eventId],
  );
  const subs = await one(
    `SELECT COUNT(*) AS total, SUM(status = 'accepted') AS accepted, SUM(status = 'rejected') AS rejected,
            SUM(status IN ('minor_revision','revised')) AS minor, SUM(status = 'withdrawn') AS withdrawn
       FROM submissions WHERE event_id = ?`, [eventId],
  );
  const rev = await one(
    `SELECT COUNT(*) AS n, ROUND(AVG(ra.overall_score), 2) AS avg_score FROM review_assignments ra
       JOIN submissions s ON s.id = ra.submission_id WHERE s.event_id = ? AND ra.status = 'completed'`, [eventId],
  );
  const byTheme = await query(
    `SELECT t.title, COUNT(s.id) AS total, SUM(s.status = 'accepted') AS accepted
       FROM themes t LEFT JOIN submissions s ON s.theme_id = t.id WHERE t.event_id = ? GROUP BY t.id, t.title ORDER BY t.position`, [eventId],
  );
  const att = await one(`SELECT COUNT(*) AS n FROM generated_documents WHERE event_id = ? AND type = 'attestation'`, [eventId]);
  const acc = await one(
    `SELECT COUNT(*) AS n FROM accommodation_bookings b JOIN accommodation_offers o ON o.id = b.offer_id WHERE o.event_id = ?`, [eventId],
  );
  const speakerCosts = await one(
    `SELECT COALESCE(SUM(travel_cost + accommodation_cost), 0) AS total FROM invited_speakers WHERE event_id = ?`, [eventId],
  );
  const [partnerRow, evFinance, mealsRow, dietaryRows, surveyRow] = await Promise.all([
    one(`SELECT COALESCE(SUM(contribution_amount), 0) AS total FROM event_partners WHERE event_id = ?`, [eventId]),
    one(`SELECT actual_expenses FROM events WHERE id = ?`, [eventId]),
    one(
      `SELECT SUM(CASE WHEN status NOT IN ('cancelled','waitlisted') AND attendance_mode = 'presential' AND needs_meal = 1 THEN 1 ELSE 0 END) AS meals_needed,
              SUM(CASE WHEN status NOT IN ('cancelled','waitlisted') AND attendance_mode = 'presential' THEN 1 ELSE 0 END) AS coffee_breaks,
              SUM(CASE WHEN status = 'waitlisted' THEN 1 ELSE 0 END) AS waitlisted,
              SUM(CASE WHEN status NOT IN ('cancelled','waitlisted') AND accessibility_needs IS NOT NULL AND accessibility_needs <> '' THEN 1 ELSE 0 END) AS accessibility_count
         FROM registrations WHERE event_id = ?`,
      [eventId],
    ),
    query(
      `SELECT dietary_needs, COUNT(*) AS n FROM registrations
        WHERE event_id = ? AND status NOT IN ('cancelled','waitlisted') AND attendance_mode = 'presential'
        GROUP BY dietary_needs`,
      [eventId],
    ),
    one(
      `SELECT COUNT(*) AS count, ROUND(AVG(overall_rating), 2) AS avg_overall,
              ROUND(AVG(org_rating), 2) AS avg_org, ROUND(AVG(scientific_rating), 2) AS avg_scientific
         FROM event_surveys WHERE event_id = ?`,
      [eventId],
    ),
  ]);
  const num = (v) => Number(v || 0);
  const registered = byCategory.reduce((a, c) => a + num(c.total), 0);
  const present = byCategory.reduce((a, c) => a + num(c.present), 0);
  const paid = byCategory.reduce((a, c) => a + num(c.paid), 0);
  const decided = num(subs.accepted) + num(subs.rejected);
  return {
    registered, paid, present, waitlisted: num(mealsRow?.waitlisted),
    attendanceRate: paid ? Math.round((present / paid) * 1000) / 10 : 0,
    byCategory: byCategory.map((c) => ({ category: c.category, total: num(c.total), paid: num(c.paid), present: num(c.present) })),
    revenue: byCategory.reduce((a, c) => a + num(c.amount), 0),
    revenueByCategory: byCategory.map((c) => ({ category: c.category, amount: num(c.amount) })),
    partnerContributions: num(partnerRow?.total),
    speakerCosts: num(speakerCosts.total),
    actualExpenses: num(evFinance?.actual_expenses),
    meals: {
      meals_needed: num(mealsRow?.meals_needed),
      coffee_breaks: num(mealsRow?.coffee_breaks),
      accessibility_count: num(mealsRow?.accessibility_count),
      byDietary: dietaryRows.map((d) => ({ need: d.dietary_needs, count: num(d.n) })),
    },
    survey: {
      count: num(surveyRow?.count),
      avgOverall: surveyRow?.avg_overall == null ? null : Number(surveyRow.avg_overall),
      avgOrg: surveyRow?.avg_org == null ? null : Number(surveyRow.avg_org),
      avgScientific: surveyRow?.avg_scientific == null ? null : Number(surveyRow.avg_scientific),
    },
    submissions: num(subs.total), accepted: num(subs.accepted), rejected: num(subs.rejected),
    minorRevision: num(subs.minor), withdrawn: num(subs.withdrawn),
    acceptanceRate: decided ? Math.round((num(subs.accepted) / decided) * 1000) / 10 : 0,
    reviews: num(rev.n), avgScore: rev.avg_score == null ? null : Number(rev.avg_score),
    byTheme: byTheme.map((t) => ({ title: t.title, total: num(t.total), accepted: num(t.accepted) })),
    attestations: num(att.n), accommodation: num(acc.n),
  };
}

/** EV-09 (Bonus) — Édition récurrente : duplique comités, thèmes, tarifs, critères en brouillon pour repasser la validation */
export async function duplicateEvent(event, user, ip = null) {
  const newTitle = `${event.title} (Nouvelle édition)`;
  const newId = await tx(async (conn) => {
    const res = await exec(
      `INSERT INTO events
         (slug, type, custom_type, scope, format, is_competition, competition_prizes, competition_rules, partner_universities,
          title, title_en, cover_image, description, description_en, objectives, organizer_id, entity_id,
          location, max_capacity, estimated_budget, budget_breakdown, submission_format, reviewers_per_submission, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft')`,
      [
        slugify(newTitle), event.type, event.custom_type, event.scope, event.format,
        event.is_competition ? 1 : 0, event.competition_prizes, event.competition_rules, event.partner_universities,
        newTitle, event.title_en, event.cover_image, event.description, event.description_en, event.objectives,
        user.id, event.entity_id, event.location, event.max_capacity, event.estimated_budget, event.budget_breakdown,
        event.submission_format, event.reviewers_per_submission,
      ],
      conn,
    );
    const id = res.insertId;
    const [themes, fees, criteria, acc, members, partners] = await Promise.all([
      query('SELECT title, title_en, position FROM themes WHERE event_id = ?', [event.id], conn),
      query('SELECT category, amount, amount_online FROM event_fees WHERE event_id = ?', [event.id], conn),
      query('SELECT label, weight, position FROM review_criteria WHERE event_id = ?', [event.id], conn),
      query('SELECT residence_name, total_places, price_per_night FROM accommodation_offers WHERE event_id = ?', [event.id], conn),
      query('SELECT user_id, committee, role, affiliation, specialty, is_external FROM committee_members WHERE event_id = ?', [event.id], conn),
      query('SELECT name, kind, logo_url, website, contribution_amount FROM event_partners WHERE event_id = ?', [event.id], conn),
    ]);
    for (const th of themes) await exec('INSERT INTO themes (event_id, title, title_en, position) VALUES (?, ?, ?, ?)', [id, th.title, th.title_en, th.position], conn);
    for (const f of fees) await exec('INSERT INTO event_fees (event_id, category, amount, amount_online) VALUES (?, ?, ?, ?)', [id, f.category, f.amount, f.amount_online], conn);
    for (const c of criteria) await exec('INSERT INTO review_criteria (event_id, label, weight, position) VALUES (?, ?, ?, ?)', [id, c.label, c.weight, c.position], conn);
    for (const a of acc) await exec('INSERT INTO accommodation_offers (event_id, residence_name, total_places, price_per_night) VALUES (?, ?, ?, ?)', [id, a.residence_name, a.total_places, a.price_per_night], conn);
    for (const m of members) await exec('INSERT INTO committee_members (event_id, user_id, committee, role, affiliation, specialty, is_external, invited_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [id, m.user_id, m.committee, m.role, m.affiliation, m.specialty, m.is_external, nowSql(), nowSql()], conn);
    for (const p of partners) await exec('INSERT INTO event_partners (event_id, name, kind, logo_url, website, contribution_amount) VALUES (?, ?, ?, ?, ?, ?)', [id, p.name, p.kind, p.logo_url, p.website, p.contribution_amount], conn);
    await audit({ eventId: id, actorId: user.id, action: 'event.duplicated', targetType: 'event', targetId: id, details: { source_event_id: event.id }, ip }, conn);
    return id;
  });
  return { id: newId };
}

/** EV-10 (Bonus) — Annulation ou report avec notification unique de tous les inscrits, auteurs et évaluateurs */
export async function changeEventStatus(event, user, data, ip = null) {
  if (['closed', 'cancelled'].includes(event.status)) throw conflict('Cet événement ne peut plus être annulé ni reporté.');
  const newStatus = data.action === 'cancel' ? 'cancelled' : 'postponed';
  if (newStatus === 'postponed' && data.new_start_date && data.new_end_date && data.new_end_date < data.new_start_date) {
    throw badRequest('La nouvelle date de fin précède la nouvelle date de début.');
  }
  await exec(
    `UPDATE events SET status = ?, cancel_reason = ?, start_date = COALESCE(?, start_date), end_date = COALESCE(?, end_date) WHERE id = ?`,
    [newStatus, data.reason, newStatus === 'postponed' ? data.new_start_date || null : null, newStatus === 'postponed' ? data.new_end_date || null : null, event.id],
  );
  if (newStatus === 'cancelled' && event.room_reservation_ref) {
    await release(event.room_reservation_ref);
  }
  await audit({ eventId: event.id, actorId: user.id, action: `event.${newStatus}`, targetType: 'event', targetId: event.id, details: { reason: data.reason }, ip });

  // Notification unique par personne (inscrits, auteurs, comités)
  const [regs, subs, com] = await Promise.all([
    query(`SELECT user_id, LOWER(email) AS email FROM registrations WHERE event_id = ? AND status <> 'cancelled'`, [event.id]),
    query(`SELECT s.submitter_id AS user_id, LOWER(u.email) AS email FROM submissions s JOIN users u ON u.id = s.submitter_id WHERE s.event_id = ?`, [event.id]),
    query(`SELECT cm.user_id, LOWER(u.email) AS email FROM committee_members cm JOIN users u ON u.id = cm.user_id WHERE cm.event_id = ?`, [event.id]),
  ]);
  const seenEmails = new Set();
  const recipients = [];
  for (const row of [...regs, ...subs, ...com]) {
    if (!row.email || seenEmails.has(row.email)) continue;
    seenEmails.add(row.email);
    recipients.push(row);
  }
  const subject = newStatus === 'cancelled'
    ? `Annulation de la manifestation — ${event.title}`
    : `Report de la manifestation — ${event.title}`;
  const dateMsg = newStatus === 'postponed' && data.new_start_date
    ? `\nNouvelles dates proposées : ${data.new_start_date} → ${data.new_end_date || data.new_start_date}.`
    : '';
  for (const r of recipients) {
    await notify({
      userId: r.user_id || null,
      email: r.email,
      subject,
      body: `La manifestation « ${event.title} » a été ${newStatus === 'cancelled' ? 'annulée' : 'reportée'}.\nMotif : ${data.reason}${dateMsg}`,
      link: `/e/${encodeURIComponent(event.slug)}`,
    });
  }
  invalidatePublic();
  return { status: newStatus, notified: recipients.length };
}

/** M7 (TB-02 & TB-03) — Tableaux de bord consolidés Faculté (N2) et Rectorat (N3) */
export async function consolidatedDashboard(user) {
  if (!['N2', 'N3'].includes(user.role)) throw forbidden('Réservé aux comptes Faculté (N2) et Rectorat (N3).');

  let facultyFilterId = null;
  if (user.role === 'N2') {
    const ent = user.entity_id ? await one('SELECT id, type, faculty_id FROM entities WHERE id = ?', [user.entity_id]) : null;
    facultyFilterId = ent ? (ent.type === 'faculty' ? ent.id : ent.faculty_id) : 0;
  }

  const events = await query(
    `SELECT e.id, e.title, e.type, e.scope, e.status, e.start_date, e.estimated_budget, e.allocated_budget,
            en.id AS entity_id, en.name AS entity_name, en.type AS entity_type, en.faculty_id,
            (SELECT COUNT(*) FROM submissions s WHERE s.event_id = e.id) AS submissions,
            (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id) AS registrations,
            (SELECT COUNT(*) FROM registrations r WHERE r.event_id = e.id AND r.status = 'paid') AS paid,
            (SELECT COALESCE(SUM(CASE WHEN r.status = 'paid' THEN r.amount ELSE 0 END), 0) FROM registrations r WHERE r.event_id = e.id) AS revenue
       FROM events e
       JOIN entities en ON en.id = e.entity_id
      WHERE e.status <> 'draft'
        AND (? IS NULL OR en.faculty_id = ?)
      ORDER BY e.start_date DESC`,
    [facultyFilterId, facultyFilterId],
  );

  const byStatus = {};
  for (const ev of events) byStatus[ev.status] = (byStatus[ev.status] || 0) + 1;

  const totals = events.reduce((acc, e) => ({
    events: acc.events + 1,
    submissions: acc.submissions + Number(e.submissions || 0),
    registrations: acc.registrations + Number(e.registrations || 0),
    paid: acc.paid + Number(e.paid || 0),
    estimated_budget: acc.estimated_budget + Number(e.estimated_budget || 0),
    allocated_budget: acc.allocated_budget + Number(e.allocated_budget || 0),
    revenue: acc.revenue + Number(e.revenue || 0),
  }), { events: 0, submissions: 0, registrations: 0, paid: 0, estimated_budget: 0, allocated_budget: 0, revenue: 0 });

  if (user.role === 'N2') {
    const byEntity = {};
    for (const e of events) {
      byEntity[e.entity_id] ??= { name: e.entity_name, type: e.entity_type, events: 0, participants: 0, allocated_budget: 0 };
      byEntity[e.entity_id].events++;
      byEntity[e.entity_id].participants += Number(e.registrations || 0);
      byEntity[e.entity_id].allocated_budget += Number(e.allocated_budget || 0);
    }
    return { level: 'N2', totals, byStatus, breakdown: Object.values(byEntity), events };
  }

  const faculties = await query(`SELECT id, name FROM entities WHERE type = 'faculty' ORDER BY name`);
  const byFaculty = faculties.map((f) => {
    const list = events.filter((e) => e.faculty_id === f.id);
    return {
      id: f.id,
      name: f.name,
      events: list.length,
      nat_int: list.filter((e) => ['national', 'international'].includes(e.scope)).length,
      validated: list.filter((e) => ['validated', 'closed'].includes(e.status)).length,
      participants: list.reduce((a, e) => a + Number(e.registrations || 0), 0),
      allocated_budget: list.reduce((a, e) => a + Number(e.allocated_budget || 0), 0),
      revenue: list.reduce((a, e) => a + Number(e.revenue || 0), 0),
    };
  });
  return { level: 'N3', totals, byStatus, faculties: byFaculty, events };
}
