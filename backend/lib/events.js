import { exec, nowSql, one, placeholders, query, tx } from './db.js';
import { audit, eventLog } from './audit.js';
import { notifyUser } from './notify.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { checkEventComplete } from './validation.js';
import { canCreateEvent, loadEvent } from './rbac.js';
import { eventTimeline, closureTimeline } from './timeline.js';
import { cached, invalidatePublic } from './cache.js';
import { checkAvailability, reserve } from './mocks/r13.js';
import { randomCode } from './tokens.js';
import { accommodationOffers } from './registrations.js';
import { EVENT_TYPE_LABELS, formatMoney } from './labels.js';

const EDITABLE_ALWAYS = ['title_en', 'description', 'description_en', 'submission_format'];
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

async function eventChildren(eventId, conn = null) {
  const [themes, fees, criteria] = await Promise.all([
    query('SELECT id, title, title_en FROM themes WHERE event_id = ? ORDER BY position, id', [eventId], conn),
    query('SELECT category, amount FROM event_fees WHERE event_id = ?', [eventId], conn),
    query('SELECT id, label, weight FROM review_criteria WHERE event_id = ? ORDER BY position, id', [eventId], conn),
  ]);
  return { themes, fees, criteria };
}

/** EV-01 — Création / sauvegarde du brouillon (sauvegarde automatique côté client) */
export async function saveEvent(user, eventId, data, access, ip) {
  let event = null;
  if (eventId) {
    event = await loadEvent(eventId);
    if (!event) throw notFound('Événement introuvable.');
    if (!access?.manage) throw forbidden();
  } else if (!canCreateEvent(user)) {
    throw forbidden("Seuls les enseignants (A2) et directeurs de laboratoire (N4) peuvent proposer un événement.");
  }

  const lockedStatus = event && ['submitted', 'n2_approved'].includes(event.status);
  if (lockedStatus) throw conflict('Le dossier est en cours de validation : modification impossible.');
  if (event?.status === 'closed') throw conflict('Événement clôturé.');
  const postValidation = event?.status === 'validated';

  if (data.entity_id) {
    const ent = await one('SELECT id FROM entities WHERE id = ?', [data.entity_id]);
    if (!ent) throw badRequest('Entité organisatrice inconnue.');
  }

  const fields = {
    type: data.type, title: data.title, title_en: data.title_en, description: data.description,
    description_en: data.description_en, objectives: data.objectives, entity_id: data.entity_id ?? user.entity_id,
    start_date: data.start_date, end_date: data.end_date, location: data.location, room_code: data.room_code,
    estimated_budget: data.estimated_budget, cfp_open_date: data.cfp_open_date, cfp_deadline: data.cfp_deadline,
    review_deadline: data.review_deadline, submission_format: data.submission_format,
    reviewers_per_submission: data.reviewers_per_submission,
  };
  // Après validation N3, seuls les champs « éditoriaux » restent modifiables (le reste exigerait une nouvelle validation)
  const allowed = postValidation ? [...EDITABLE_ALWAYS, 'room_code'] : Object.keys(fields);
  const entries = Object.entries(fields).filter(([k, v]) => allowed.includes(k) && v !== undefined);
  if (!event && !fields.entity_id) throw badRequest("L'entité organisatrice est obligatoire.");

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
      // Colonnes issues d'une liste blanche codée en dur ; valeurs toujours paramétrées
      await exec(
        `UPDATE events SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE id = ?`,
        [...entries.map(([, v]) => v ?? null), evId],
        conn,
      );
    }

    if (data.themes && !postValidation) await upsertThemes(evId, data.themes, conn);
    if (data.themes && postValidation) await upsertThemes(evId, data.themes, conn, { allowDelete: false });
    if (data.fees && !postValidation) {
      for (const cat of ['presenter', 'listener', 'student']) {
        await exec(
          `INSERT INTO event_fees (event_id, category, amount) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE amount = VALUES(amount)`,
          [evId, cat, data.fees[cat]], conn,
        );
      }
    }
    if (data.criteria) await upsertCriteria(evId, data.criteria, conn);
    if (data.accommodation) await upsertAccommodation(evId, data.accommodation, conn);
    return evId;
  });

  const fresh = await loadEvent(id);
  if (fresh.room_code && fresh.start_date && fresh.end_date) {
    const avail = await checkAvailability(fresh.room_code, fresh.start_date, fresh.end_date, fresh.room_reservation_ref);
    if (!avail.exists) roomWarning = 'Salle inconnue dans R13.';
    else if (!avail.available) roomWarning = `Salle déjà réservée (${avail.conflicts.map((c) => `${c.start_date} → ${c.end_date}`).join(', ')}).`;
    else if (postValidation && !fresh.room_reservation_ref) {
      const r = await reserve(fresh.room_code, fresh.start_date, fresh.end_date, fresh.title);
      if (r.ok) await exec('UPDATE events SET room_reservation_ref = ? WHERE id = ?', [r.reference, id]);
    }
  }
  invalidatePublic();
  return { id, slug: fresh.slug, status: fresh.status, room_warning: roomWarning };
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

async function usersWithRole(role, facultyId = null) {
  if (role === 'N2') {
    return query(
      `SELECT u.id FROM users u JOIN entities en ON en.id = u.entity_id
        WHERE u.role = 'N2' AND u.is_active = 1 AND (en.id = ? OR en.faculty_id = ?)`,
      [facultyId, facultyId],
    );
  }
  return query('SELECT id FROM users WHERE role = ? AND is_active = 1', [role]);
}

/** W1 étape 1 — Soumission de la proposition (accusé de réception horodaté) */
export async function submitEvent(user, event, ip) {
  if (!['draft', 'returned'].includes(event.status)) throw conflict('Cette proposition a déjà été soumise.');
  const children = await eventChildren(event.id);
  const errors = checkEventComplete(event, children);
  if (errors.length) throw badRequest('Proposition incomplète.', errors);
  if (event.room_code) {
    const avail = await checkAvailability(event.room_code, event.start_date, event.end_date);
    if (!avail.available) throw conflict('La salle choisie est déjà réservée sur ces dates (R13). Choisissez-en une autre.');
  }
  const now = nowSql();
  await exec(`UPDATE events SET status = 'submitted', submitted_at = ?, return_reason = NULL WHERE id = ?`, [now, event.id]);
  await audit({ eventId: event.id, actorId: user.id, action: 'event.submitted', targetType: 'event', targetId: event.id, details: { estimated_budget: event.estimated_budget }, ip });
  await notifyUser(user.id, `Accusé de réception — ${event.title}`,
    `Votre proposition « ${event.title} » a été reçue le ${now} (UTC) et transmise à la faculté (N2) pour avis.`,
    `/app.html#/events/${event.id}`);
  for (const u of await usersWithRole('N2', event.entity_faculty_id)) {
    await notifyUser(u.id, `Proposition à examiner — ${event.title}`,
      `Une nouvelle proposition (${EVENT_TYPE_LABELS[event.type]}, budget prévisionnel ${formatMoney(event.estimated_budget)}) attend votre avis motivé.`,
      `/app.html#/events/${event.id}`);
  }
  return { status: 'submitted', submitted_at: now };
}

/** EV-02 / W1 étapes 2-3 — Avis N2 puis validation finale N3 */
export async function validateEvent(user, event, access, data, ip) {
  const level = access.validateN2 ? 'N2' : access.validateN3 ? 'N3' : null;
  if (!level) throw forbidden("Vous n'êtes pas habilité à valider cette proposition à ce stade.");
  if (level === 'N3' && data.decision === 'approved' && (data.allocated_budget == null || !data.budget_code)) {
    throw badRequest('Le budget alloué et le code budgétaire sont obligatoires pour la validation finale.', [
      ...(data.allocated_budget == null ? [{ field: 'allocated_budget', message: 'Budget alloué obligatoire.' }] : []),
      ...(!data.budget_code ? [{ field: 'budget_code', message: 'Code budgétaire obligatoire.' }] : []),
    ]);
  }
  const now = nowSql();
  let roomNote = '';
  await tx(async (conn) => {
    const locked = await one('SELECT status FROM events WHERE id = ? FOR UPDATE', [event.id], conn);
    const expected = level === 'N2' ? 'submitted' : 'n2_approved';
    if (locked.status !== expected) throw conflict('Le statut du dossier a changé : rechargez la page.');
    await exec(
      `INSERT INTO event_validations (event_id, level, decision, opinion, resources, allocated_budget, budget_code, decided_by, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [event.id, level, data.decision, data.opinion, data.resources, level === 'N3' ? data.allocated_budget : null,
        level === 'N3' ? data.budget_code : null, user.id, now],
      conn,
    );
    if (data.decision === 'rejected') {
      await exec(`UPDATE events SET status = 'returned', return_reason = ? WHERE id = ?`, [data.opinion, event.id], conn);
    } else if (level === 'N2') {
      await exec(`UPDATE events SET status = 'n2_approved', resources_allocated = ? WHERE id = ?`, [data.resources, event.id], conn);
    } else {
      await exec(
        `UPDATE events SET status = 'validated', allocated_budget = ?, budget_code = ?, published_at = ?,
                resources_allocated = COALESCE(?, resources_allocated) WHERE id = ?`,
        [data.allocated_budget, data.budget_code, now, data.resources, event.id], conn,
      );
    }
    await audit({
      eventId: event.id, actorId: user.id, action: `event.${level.toLowerCase()}_${data.decision === 'approved' ? 'approved' : 'rejected'}`,
      targetType: 'event', targetId: event.id,
      details: { opinion: data.opinion, budget_code: data.budget_code, allocated_budget: data.allocated_budget }, ip,
    }, conn);
  });

  if (level === 'N3' && data.decision === 'approved' && event.room_code && event.start_date) {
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
    await notifyUser(event.organizer_id, `Proposition renvoyée (${level}) — ${event.title}`,
      `Votre proposition est renvoyée par ${level === 'N2' ? 'la faculté' : 'le rectorat'} avec le motif suivant :\n${data.opinion}\nVous pouvez la corriger et la soumettre à nouveau.`, link);
  } else if (level === 'N2') {
    await notifyUser(event.organizer_id, `Avis favorable de la faculté — ${event.title}`, `Avis N2 : ${data.opinion}\nLe dossier est transmis au rectorat (N3).`, link);
    for (const u of await usersWithRole('N3')) {
      await notifyUser(u.id, `Validation finale requise — ${event.title}`, 'Une proposition ayant reçu un avis favorable de la faculté attend la validation du budget et le code budgétaire.', link);
    }
  } else {
    await notifyUser(event.organizer_id, `Événement validé et publié — ${event.title}`,
      `Le rectorat a validé l'événement (budget alloué : ${formatMoney(data.allocated_budget)}, code budgétaire : ${data.budget_code}).` +
      `\nLa page publique est en ligne et l'appel à communications s'ouvrira aux dates prévues.${roomNote}`, link);
  }
  invalidatePublic();
  return { level, decision: data.decision };
}

/** Détail complet pour l'espace privé (filtré selon les droits) */
export async function eventDetail(event, access, user) {
  const children = await eventChildren(event.id);
  const [validations, committee, rooms, counts, accommodation] = await Promise.all([
    query(
      `SELECT v.level, v.decision, v.opinion, v.resources, v.allocated_budget, v.budget_code, v.decided_at, u.full_name AS decided_by
         FROM event_validations v JOIN users u ON u.id = v.decided_by WHERE v.event_id = ? ORDER BY v.decided_at`,
      [event.id],
    ),
    query(
      `SELECT cm.id, cm.role, cm.affiliation, cm.is_external, cm.invited_at, cm.accepted_at, u.full_name, u.email, u.id AS user_id
         FROM committee_members cm JOIN users u ON u.id = cm.user_id WHERE cm.event_id = ? ORDER BY cm.role, u.full_name`,
      [event.id],
    ),
    event.room_code ? query('SELECT code, name, building, capacity FROM mock_r13_rooms WHERE code = ?', [event.room_code]) : [],
    one(
      `SELECT (SELECT COUNT(*) FROM submissions WHERE event_id = ?) AS submissions,
              (SELECT COUNT(*) FROM submissions WHERE event_id = ? AND status = 'accepted') AS accepted,
              (SELECT COUNT(*) FROM submissions WHERE event_id = ? AND status = 'accepted' AND has_final = 1) AS final_versions,
              (SELECT COUNT(*) FROM registrations WHERE event_id = ?) AS registrations,
              (SELECT COUNT(*) FROM registrations WHERE event_id = ? AND status = 'paid') AS paid,
              (SELECT COUNT(*) FROM registrations WHERE event_id = ? AND present = 1) AS present`,
      [event.id, event.id, event.id, event.id, event.id, event.id],
    ),
    accommodationOffers(event.id),
  ]);
  const log = await eventLog(event.id);
  const chronological = [...log].reverse();
  const canSeeLog = access.manage || ['N2', 'N3'].includes(user.role) || access.chair;
  return {
    event: { ...event, organizer_email: access.manage ? event.organizer_email : undefined },
    ...children,
    accommodation,
    room: rooms[0] || null,
    validations,
    committee: committee.map((m) => ({ ...m, email: access.manage || access.chair ? m.email : undefined })),
    counts,
    timeline: eventTimeline(event, chronological),
    w4_timeline: closureTimeline(event, chronological, counts),
    log: canSeeLog ? log.slice(0, 200) : [],
    access,
  };
}

// ---------------- Page publique (EV-04, EV-06) ----------------

export async function publicEvent(slug) {
  return cached(`public:event:${slug}`, 30000, async () => {
    const ev = await one(
      `SELECT e.id, e.slug, e.type, e.title, e.title_en, e.description, e.description_en, e.objectives,
              e.start_date, e.end_date, e.location, e.room_code, e.cfp_open_date, e.cfp_deadline, e.review_deadline,
              e.submission_format, e.status, e.published_at, e.asjp_doi, e.bib_reference,
              en.name AS entity_name, u.full_name AS organizer_name
         FROM events e JOIN entities en ON en.id = e.entity_id JOIN users u ON u.id = e.organizer_id
        WHERE e.slug = ? AND e.status IN ('validated','closed')`,
      [slug],
    );
    if (!ev) return null;
    const [themes, fees, committee, sessions, items, room] = await Promise.all([
      query('SELECT id, title, title_en FROM themes WHERE event_id = ? ORDER BY position, id', [ev.id]),
      query('SELECT category, amount FROM event_fees WHERE event_id = ?', [ev.id]),
      query(
        `SELECT u.full_name, cm.affiliation, cm.role FROM committee_members cm JOIN users u ON u.id = cm.user_id
          WHERE cm.event_id = ? ORDER BY cm.role = 'chair' DESC, u.full_name`, [ev.id],
      ),
      query('SELECT id, title, day, start_time, end_time, room, chair_name FROM program_sessions WHERE event_id = ? ORDER BY day, start_time', [ev.id]),
      query(
        `SELECT pi.session_id, pi.presenter_name, pi.start_time, pi.end_time, s.title, s.number
           FROM program_items pi JOIN submissions s ON s.id = pi.submission_id
           JOIN program_sessions ps ON ps.id = pi.session_id
          WHERE ps.event_id = ? AND s.status = 'accepted' ORDER BY pi.start_time`, [ev.id],
      ),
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
      program: sessions.map((s) => ({
        title: s.title, day: s.day, start_time: s.start_time.slice(0, 5), end_time: s.end_time.slice(0, 5),
        room: s.room, chair_name: s.chair_name,
        items: items.filter((i) => i.session_id === s.id).map((i) => ({
          title: i.title, number: i.number, presenter_name: i.presenter_name,
          start_time: i.start_time.slice(0, 5), end_time: i.end_time.slice(0, 5),
        })),
      })),
    };
  });
}

export async function publicEventList() {
  return cached('public:list', 30000, () => query(
    `SELECT e.slug, e.type, e.title, e.title_en, e.start_date, e.end_date, e.location, e.cfp_open_date, e.cfp_deadline,
            e.status, en.name AS entity_name
       FROM events e JOIN entities en ON en.id = e.entity_id
      WHERE e.status IN ('validated','closed')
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

/** EV-06 — Programme construit à partir des communications acceptées */
export async function saveProgram(event, sessions, user, ip) {
  const accepted = await query(`SELECT id FROM submissions WHERE event_id = ? AND status = 'accepted'`, [event.id]);
  const acceptedIds = new Set(accepted.map((a) => a.id));
  const seen = new Set();
  for (const s of sessions) {
    if (s.end_time <= s.start_time) throw badRequest(`Session « ${s.title} » : l'heure de fin doit suivre l'heure de début.`);
    if (event.start_date && (s.day < event.start_date || s.day > event.end_date)) {
      throw badRequest(`Session « ${s.title} » : le jour doit être compris dans les dates de l'événement.`);
    }
    for (const it of s.items) {
      if (!acceptedIds.has(it.submission_id)) throw badRequest('Seules les communications acceptées peuvent figurer au programme.');
      if (seen.has(it.submission_id)) throw badRequest('Une communication ne peut figurer qu’une fois au programme.');
      seen.add(it.submission_id);
      if (it.start_time < s.start_time || it.end_time > s.end_time || it.end_time <= it.start_time) {
        throw badRequest(`Horaires incohérents dans la session « ${s.title} ».`);
      }
    }
  }
  await tx(async (conn) => {
    await exec('DELETE FROM program_sessions WHERE event_id = ?', [event.id], conn);
    for (const s of sessions) {
      const r = await exec(
        'INSERT INTO program_sessions (event_id, title, day, start_time, end_time, room, chair_name) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [event.id, s.title, s.day, s.start_time, s.end_time, s.room, s.chair_name], conn,
      );
      for (const it of s.items) {
        await exec(
          'INSERT INTO program_items (session_id, submission_id, presenter_name, start_time, end_time) VALUES (?, ?, ?, ?, ?)',
          [r.insertId, it.submission_id, it.presenter_name, it.start_time, it.end_time], conn,
        );
      }
    }
    await audit({ eventId: event.id, actorId: user.id, action: 'event.program_updated', targetType: 'event', targetId: event.id, details: { sessions: sessions.length }, ip }, conn);
  });
  invalidatePublic();
  return { sessions: sessions.length };
}

export async function programForEditor(eventId) {
  const sessions = await query('SELECT * FROM program_sessions WHERE event_id = ? ORDER BY day, start_time', [eventId]);
  const items = await query(
    `SELECT pi.* FROM program_items pi JOIN program_sessions ps ON ps.id = pi.session_id WHERE ps.event_id = ? ORDER BY pi.start_time`, [eventId],
  );
  const accepted = await query(
    `SELECT s.id, s.number, s.title,
            (SELECT full_name FROM submission_authors sa WHERE sa.submission_id = s.id ORDER BY sa.is_corresponding DESC, sa.position LIMIT 1) AS first_author
       FROM submissions s WHERE s.event_id = ? AND s.status = 'accepted' ORDER BY s.number`, [eventId],
  );
  return {
    sessions: sessions.map((s) => ({
      title: s.title, day: s.day, start_time: s.start_time.slice(0, 5), end_time: s.end_time.slice(0, 5),
      room: s.room, chair_name: s.chair_name,
      items: items.filter((i) => i.session_id === s.id).map((i) => ({
        submission_id: i.submission_id, presenter_name: i.presenter_name,
        start_time: i.start_time.slice(0, 5), end_time: i.end_time.slice(0, 5),
      })),
    })),
    accepted,
  };
}

/** Statistiques (IN-06, PO-04) */
export async function eventStats(eventId) {
  const byCategory = await query(
    `SELECT category, COUNT(*) AS total, SUM(status = 'paid') AS paid, SUM(present = 1) AS present,
            SUM(CASE WHEN status = 'paid' THEN amount ELSE 0 END) AS amount
       FROM registrations WHERE event_id = ? GROUP BY category`, [eventId],
  );
  const subs = await one(
    `SELECT COUNT(*) AS total, SUM(status = 'accepted') AS accepted, SUM(status = 'rejected') AS rejected,
            SUM(status IN ('minor_revision','revised')) AS minor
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
  const num = (v) => Number(v || 0);
  const registered = byCategory.reduce((a, c) => a + num(c.total), 0);
  const present = byCategory.reduce((a, c) => a + num(c.present), 0);
  const paid = byCategory.reduce((a, c) => a + num(c.paid), 0);
  const decided = num(subs.accepted) + num(subs.rejected);
  return {
    registered, paid, present,
    attendanceRate: paid ? Math.round((present / paid) * 1000) / 10 : 0,
    byCategory: byCategory.map((c) => ({ category: c.category, total: num(c.total), paid: num(c.paid), present: num(c.present) })),
    revenue: byCategory.reduce((a, c) => a + num(c.amount), 0),
    revenueByCategory: byCategory.map((c) => ({ category: c.category, amount: num(c.amount) })),
    submissions: num(subs.total), accepted: num(subs.accepted), rejected: num(subs.rejected), minorRevision: num(subs.minor),
    acceptanceRate: decided ? Math.round((num(subs.accepted) / decided) * 1000) / 10 : 0,
    reviews: num(rev.n), avgScore: rev.avg_score == null ? null : Number(rev.avg_score),
    byTheme: byTheme.map((t) => ({ title: t.title, total: num(t.total), accepted: num(t.accepted) })),
    attestations: num(att.n), accommodation: num(acc.n),
  };
}

