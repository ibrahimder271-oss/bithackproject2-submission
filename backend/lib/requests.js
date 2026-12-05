import { exec, nowSql, one, placeholders, query, tx } from './db.js';
import { audit } from './audit.js';
import { notify, notifyUser } from './notify.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { formatMoney, REQUEST_TYPE_LABELS } from './labels.js';
import { issuePaymentDocuments } from './registrations.js';
import { generateBatchExecutiveSummary, scoreParticipantRequest } from './ai.js';

const DIRECT_RESOLVABLE_TYPES = new Set(['certificate_rectification']);

export function requestRequiresDeanDirector(requestType) {
  return !DIRECT_RESOLVABLE_TYPES.has(requestType);
}

/** Dépôt d'une demande par un participant (connecté ou via son lien/jeton d'inscription) */
export async function submitParticipantRequest(event, data, { user = null, reg = null } = {}, ip = null) {
  const fullName = reg?.full_name || user?.full_name || data.full_name;
  const email = reg?.email || user?.email || data.email;
  const institution = reg?.institution || user?.institution || data.institution;
  const category = reg?.category || data.category || 'listener';

  if (!fullName || !email || !institution) {
    throw badRequest('Nom complet, e-mail et établissement sont obligatoires.');
  }

  let registrationId = reg?.id || data.registration_id || null;
  if (!registrationId && email) {
    const linked = await one(
      'SELECT id FROM registrations WHERE event_id = ? AND email = ?',
      [event.id, email.toLowerCase()],
    );
    if (linked) registrationId = linked.id;
  }

  const requiresDeanDirector = requestRequiresDeanDirector(data.request_type) ? 1 : 0;
  const now = nowSql();
  const res = await exec(
    `INSERT INTO participant_requests
       (event_id, registration_id, user_id, requester_name, requester_email, institution,
        participant_category, request_type, subject, details, requested_amount,
        requires_dean_director, priority_score, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 50, 'pending', ?)`,
    [
      event.id, registrationId, user?.id ?? reg?.user_id ?? null,
      fullName, email.toLowerCase(), institution, category,
      data.request_type, data.subject, data.details,
      requiresDeanDirector ? Number(data.requested_amount || 0) : 0,
      requiresDeanDirector, now,
    ],
  );

  await audit({
    eventId: event.id,
    actorId: user?.id ?? null,
    action: 'request.submitted',
    targetType: 'participant_request',
    targetId: res.insertId,
    details: { type: data.request_type, amount: data.requested_amount, requires_n2_n3: Boolean(requiresDeanDirector) },
    ip,
  });

  // Notification organisateur + collaborateurs chargés des demandes
  const staff = await query(
    `SELECT DISTINCT user_id FROM (
       SELECT organizer_id AS user_id FROM events WHERE id = ?
       UNION
       SELECT user_id FROM event_collaborators WHERE event_id = ? AND can_triage_req = 1
     ) t`,
    [event.id, event.id],
  );
  for (const s of staff) {
    await notifyUser(
      s.user_id,
      `Nouvelle demande participant — ${event.title}`,
      `${fullName} (${institution}) a déposé une demande « ${REQUEST_TYPE_LABELS[data.request_type]} » : ${data.subject}.`,
      `/app.html#/events/${event.id}/requests`,
    );
  }

  return { id: res.insertId, status: 'pending', requires_dean_director: Boolean(requiresDeanDirector) };
}

/** Vue complète des demandes & lots d'un événement pour organisateur / collaborateurs / N2 / N3 */
export async function listEventRequests(eventId) {
  const [requests, batches] = await Promise.all([
    query(
      `SELECT r.*, b.batch_code, b.status AS batch_status, res_u.full_name AS resolved_by_name
         FROM participant_requests r
         LEFT JOIN request_batches b ON b.id = r.batch_id
         LEFT JOIN users res_u ON res_u.id = r.resolved_by
        WHERE r.event_id = ?
        ORDER BY FIELD(r.status, 'pending', 'ai_triaged', 'in_batch', 'n2_approved', 'waitlisted', 'approved', 'rejected'),
                 r.priority_score DESC, r.created_at DESC`,
      [eventId],
    ),
    query(
      `SELECT b.*, cu.full_name AS created_by_name, u2.full_name AS n2_name, u3.full_name AS n3_name
         FROM request_batches b
         JOIN users cu ON cu.id = b.created_by
         LEFT JOIN users u2 ON u2.id = b.n2_decided_by
         LEFT JOIN users u3 ON u3.id = b.n3_decided_by
        WHERE b.event_id = ?
        ORDER BY FIELD(b.status, 'n2_approved', 'pending_n2', 'draft', 'approved', 'rejected'), b.created_at DESC`,
      [eventId],
    ),
  ]);

  const counts = {
    total: requests.length,
    pending: requests.filter((r) => r.status === 'pending').length,
    ai_triaged: requests.filter((r) => r.status === 'ai_triaged').length,
    in_batch: requests.filter((r) => r.status === 'in_batch' || r.status === 'n2_approved').length,
    approved: requests.filter((r) => r.status === 'approved').length,
    waitlisted: requests.filter((r) => r.status === 'waitlisted').length,
    rejected: requests.filter((r) => r.status === 'rejected').length,
    requires_n2_n3_open: requests.filter((r) => r.requires_dean_director && ['pending', 'ai_triaged'].includes(r.status)).length,
    total_requested_amount: requests
      .filter((r) => ['pending', 'ai_triaged', 'in_batch', 'n2_approved'].includes(r.status))
      .reduce((sum, r) => sum + Number(r.requested_amount || 0), 0),
    batches_pending_n2: batches.filter((b) => b.status === 'pending_n2').length,
    batches_n2_approved: batches.filter((b) => b.status === 'n2_approved').length,
  };

  return { requests, batches, counts };
}

/** Analyse IA + option Traitement IA direct (rôles autorisés) */
export async function runAiTriage(event, user, { applyDirect = false } = {}, ip = null) {
  const candidates = await query(
    `SELECT * FROM participant_requests WHERE event_id = ? AND status IN ('pending', 'ai_triaged')`,
    [event.id],
  );
  if (!candidates.length) {
    return { analyzed: 0, direct_resolved: 0, ready_for_batch: 0, waitlisted: 0, rejected: 0 };
  }

  const [subs, accOffers, spentRow] = await Promise.all([
    query(
      `SELECT LOWER(sa.email) AS email, s.status
         FROM submission_authors sa JOIN submissions s ON s.id = sa.submission_id
        WHERE s.event_id = ?`,
      [event.id],
    ),
    query(
      `SELECT o.total_places - (SELECT COUNT(*) FROM accommodation_bookings b WHERE b.offer_id = o.id) AS remaining
         FROM accommodation_offers o WHERE o.event_id = ?`,
      [event.id],
    ),
    one(
      `SELECT COALESCE(SUM(requested_amount), 0) AS spent
         FROM participant_requests WHERE event_id = ? AND status = 'approved'`,
      [event.id],
    ),
  ]);

  const presenterEmails = new Set(subs.map((s) => s.email));
  const acceptedAuthorEmails = new Set(subs.filter((s) => s.status === 'accepted').map((s) => s.email));
  const emailCounts = new Map();
  for (const c of candidates) {
    const em = String(c.requester_email || '').toLowerCase();
    emailCounts.set(em, (emailCounts.get(em) || 0) + 1);
  }
  const remainingAccommodation = accOffers.reduce((a, o) => a + Math.max(0, Number(o.remaining || 0)), 0);
  const budgetCap = Number(event.allocated_budget || event.estimated_budget || 500000);
  const remainingBudget = Math.max(0, budgetCap - Number(spentRow?.spent || 0));

  const now = nowSql();
  let directResolved = 0;
  let readyForBatch = 0;
  let waitlisted = 0;
  let rejected = 0;

  await tx(async (conn) => {
    for (const req of candidates) {
      const em = String(req.requester_email || '').toLowerCase();
      const analysis = scoreParticipantRequest(req, {
        presenterEmails,
        acceptedAuthorEmails,
        duplicateCount: emailCounts.get(em) || 1,
        remainingBudget,
        remainingAccommodation,
      });

      let nextStatus = 'ai_triaged';
      let resolutionNote = null;
      let resolvedBy = null;
      let resolvedAt = null;

      if (applyDirect) {
        if (!req.requires_dean_director && analysis.ai_recommendation === 'approve') {
          nextStatus = 'approved';
          resolutionNote = `[Traitement IA direct] ${analysis.ai_rationale}`;
          resolvedBy = user.id;
          resolvedAt = now;
          directResolved++;
        } else if (analysis.ai_recommendation === 'reject') {
          nextStatus = 'rejected';
          resolutionNote = `[Traitement IA direct] ${analysis.ai_rationale}`;
          resolvedBy = user.id;
          resolvedAt = now;
          rejected++;
        } else if (analysis.ai_recommendation === 'waitlist') {
          nextStatus = 'waitlisted';
          resolutionNote = `[Traitement IA direct] ${analysis.ai_rationale}`;
          resolvedBy = user.id;
          resolvedAt = now;
          waitlisted++;
        } else {
          readyForBatch++;
        }
      } else if (analysis.ai_recommendation === 'escalate_batch') {
        readyForBatch++;
      }

      await exec(
        `UPDATE participant_requests
            SET priority_score = ?, ai_recommendation = ?, ai_confidence = ?, ai_rationale = ?,
                ai_analyzed_at = ?, status = ?, resolution_note = COALESCE(?, resolution_note),
                resolved_by = COALESCE(?, resolved_by), resolved_at = COALESCE(?, resolved_at)
          WHERE id = ?`,
        [
          analysis.priority_score, analysis.ai_recommendation, analysis.ai_confidence,
          analysis.ai_rationale, now, nextStatus, resolutionNote, resolvedBy, resolvedAt, req.id,
        ],
        conn,
      );
    }

    await audit({
      eventId: event.id,
      actorId: user.id,
      action: applyDirect ? 'request.ai_applied' : 'request.ai_triaged',
      targetType: 'event',
      targetId: event.id,
      details: { analyzed: candidates.length, applyDirect, directResolved, readyForBatch, waitlisted, rejected },
      ip,
    }, conn);
  });

  return { analyzed: candidates.length, direct_resolved: directResolved, ready_for_batch: readyForBatch, waitlisted, rejected };
}

/** Traitement unitaire direct par l'organisateur / collaborateur (bloqué si approbation requiert Doyen + Directeur) */
export async function decideSingleRequest(event, requestId, user, { decision, note = null }, ip = null) {
  const req = await one('SELECT * FROM participant_requests WHERE id = ? AND event_id = ?', [requestId, event.id]);
  if (!req) throw notFound('Demande introuvable.');
  if (['in_batch', 'n2_approved', 'approved'].includes(req.status)) {
    throw conflict('Cette demande est déjà traitée ou intégrée dans un lot N2/N3.');
  }
  if (decision === 'approved' && req.requires_dean_director) {
    throw forbidden(
      "Cette demande financière ou de quota requiert l'approbation du Doyen (N2) puis du Directeur/Rectorat (N3). Groupez-la dans un lot d'approbation.",
    );
  }
  const now = nowSql();
  await exec(
    `UPDATE participant_requests
        SET status = ?, resolution_note = ?, resolved_by = ?, resolved_at = ?
      WHERE id = ?`,
    [decision, note || 'Décision directe de la coordination.', user.id, now, req.id],
  );
  await audit({
    eventId: event.id,
    actorId: user.id,
    action: `request.${decision}`,
    targetType: 'participant_request',
    targetId: req.id,
    details: { note },
    ip,
  });
  await notify({
    userId: req.user_id,
    email: req.requester_email,
    subject: `Suivi de votre demande — ${event.title}`,
    body: `Votre demande « ${req.subject} » a été traitée (statut : ${decision}).\n${note ? `Motif : ${note}` : ''}`,
  });
  return { id: req.id, status: decision };
}

/** Solution haute volumétrie : création d'un lot groupé transmis au Doyen (N2) puis Directeur/Rectorat (N3) */
export async function createAndSubmitBatch(event, user, data, ip = null) {
  let selected = [];
  if (data.auto_select_ai) {
    // Assure que les demandes en attente sont d'abord scorées si pas encore triées
    await runAiTriage(event, user, { applyDirect: false }, ip);
    const poolRows = await query(
      `SELECT * FROM participant_requests
        WHERE event_id = ? AND requires_dean_director = 1
          AND status IN ('pending', 'ai_triaged', 'waitlisted')
          AND (ai_recommendation IS NULL OR ai_recommendation IN ('escalate_batch', 'approve'))
        ORDER BY priority_score DESC, created_at ASC`,
      [event.id],
    );
    let running = 0;
    const cap = data.max_budget != null ? Number(data.max_budget) : Infinity;
    for (const r of poolRows) {
      const amt = Number(r.requested_amount || 0);
      if (running + amt <= cap) {
        selected.push(r);
        running += amt;
      }
    }
  } else {
    const ids = data.request_ids || [];
    if (!ids.length) throw badRequest('Sélectionnez au moins une demande à regrouper en lot.');
    selected = await query(
      `SELECT * FROM participant_requests
        WHERE event_id = ? AND id IN (${placeholders(ids)}) AND status IN ('pending', 'ai_triaged', 'waitlisted')`,
      [event.id, ...ids],
    );
  }

  if (!selected.length) {
    throw conflict("Aucune demande éligible à regrouper dans ce lot (vérifiez les statuts ou le plafond budgétaire).");
  }

  const totalAmount = selected.reduce((s, r) => s + Number(r.requested_amount || 0), 0);
  const aiSummary = generateBatchExecutiveSummary(event, selected);
  const initialStatus = data.submit_to_dean ? 'pending_n2' : 'draft';
  const reqStatus = data.submit_to_dean ? 'in_batch' : 'in_batch';
  const now = nowSql();

  const created = await tx(async (conn) => {
    await one('SELECT id FROM events WHERE id = ? FOR UPDATE', [event.id], conn);
    const { n } = await one('SELECT COUNT(*) AS n FROM request_batches WHERE event_id = ?', [event.id], conn);
    const batchCode = `LOT-EV${event.id}-${String(Number(n) + 1).padStart(3, '0')}`;
    const res = await exec(
      `INSERT INTO request_batches
         (event_id, batch_code, title, created_by, ai_summary, organizer_note, total_requests, total_amount, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [event.id, batchCode, data.title, user.id, aiSummary, data.organizer_note ?? null, selected.length, totalAmount, initialStatus, now],
      conn,
    );
    const batchId = res.insertId;
    const selIds = selected.map((s) => s.id);
    await exec(
      `UPDATE participant_requests SET batch_id = ?, status = ? WHERE id IN (${placeholders(selIds)})`,
      [batchId, reqStatus, ...selIds],
      conn,
    );
    await audit({
      eventId: event.id,
      actorId: user.id,
      action: 'request_batch.created',
      targetType: 'request_batch',
      targetId: batchId,
      details: { batch_code: batchCode, total_requests: selected.length, total_amount: totalAmount, status: initialStatus },
      ip,
    }, conn);
    return { id: batchId, batch_code: batchCode };
  });

  if (data.submit_to_dean) {
    const deans = await query(
      `SELECT u.id FROM users u JOIN entities en ON en.id = u.entity_id
        WHERE u.role = 'N2' AND u.is_active = 1 AND (en.id = ? OR en.faculty_id = ?)`,
      [event.entity_faculty_id, event.entity_faculty_id],
    );
    for (const d of deans) {
      await notifyUser(
        d.id,
        `Lot de demandes à approuver (N2) — ${created.batch_code}`,
        `${selected.length} demandes participants (${formatMoney(totalAmount)}) pour « ${event.title} » attendent l'avis du Doyen (N2).`,
        `/app.html#/events/${event.id}/requests`,
      );
    }
  }

  return {
    ...created,
    status: initialStatus,
    total_requests: selected.length,
    total_amount: totalAmount,
    ai_summary: aiSummary,
  };
}

/** Approbation groupée par le Doyen (N2) puis par le Directeur / Rectorat (N3) */
export async function validateRequestBatch(event, batchId, user, access, data, ip = null) {
  const level = access.batchValidateN2 ? 'N2' : access.batchValidateN3 ? 'N3' : null;
  if (!level) throw forbidden("Seuls le Doyen (N2) et le Directeur/Rectorat (N3) peuvent valider un lot de demandes.");
  if (level === 'N3' && data.decision === 'approved' && !data.budget_code && !event.budget_code) {
    throw badRequest('Un code budgétaire est requis pour l’imputation finale N3.');
  }

  const now = nowSql();
  const excludedSet = new Set(data.exclude_request_ids || []);
  let finalItems = [];
  let batchCode = '';
  const regsToIssueDocs = [];

  await tx(async (conn) => {
    const batch = await one('SELECT * FROM request_batches WHERE id = ? AND event_id = ? FOR UPDATE', [batchId, event.id], conn);
    if (!batch) throw notFound('Lot de demandes introuvable.');
    batchCode = batch.batch_code;

    const expected = level === 'N2' ? 'pending_n2' : 'n2_approved';
    if (batch.status !== expected) {
      throw conflict(`Statut incompatible pour validation ${level} (statut actuel : ${batch.status}).`);
    }

    const items = await query(
      `SELECT * FROM participant_requests WHERE batch_id = ? AND status IN ('in_batch', 'n2_approved')`,
      [batch.id],
      conn,
    );

    const kept = [];
    const excluded = [];
    for (const it of items) {
      if (excludedSet.has(it.id)) excluded.push(it);
      else kept.push(it);
    }

    if (excluded.length) {
      const exIds = excluded.map((x) => x.id);
      await exec(
        `UPDATE participant_requests
            SET status = 'waitlisted', batch_id = NULL, resolution_note = ?, resolved_by = ?, resolved_at = ?
          WHERE id IN (${placeholders(exIds)})`,
        [`Exclu du lot ${batch.batch_code} par ${level} : ${data.opinion}`, user.id, now, ...exIds],
        conn,
      );
    }

    const totalKeptAmount = kept.reduce((s, r) => s + Number(r.requested_amount || 0), 0);

    if (data.decision === 'rejected') {
      await exec(
        `UPDATE request_batches
            SET status = 'rejected',
                ${level === 'N2' ? 'n2_decided_by = ?, n2_decision = ?, n2_opinion = ?, n2_decided_at = ?' : 'n3_decided_by = ?, n3_decision = ?, n3_opinion = ?, n3_decided_at = ?'}
          WHERE id = ?`,
        [user.id, 'rejected', data.opinion, now, batch.id],
        conn,
      );
      if (kept.length) {
        const kIds = kept.map((x) => x.id);
        await exec(
          `UPDATE participant_requests
              SET status = 'rejected', resolution_note = ?, resolved_by = ?, resolved_at = ?
            WHERE id IN (${placeholders(kIds)})`,
          [`Lot ${batch.batch_code} refusé par ${level} : ${data.opinion}`, user.id, now, ...kIds],
          conn,
        );
      }
      finalItems = kept;
    } else if (level === 'N2') {
      await exec(
        `UPDATE request_batches
            SET status = 'n2_approved', total_requests = ?, total_amount = ?,
                n2_decided_by = ?, n2_decision = 'approved', n2_opinion = ?, n2_decided_at = ?
          WHERE id = ?`,
        [kept.length, totalKeptAmount, user.id, data.opinion, now, batch.id],
        conn,
      );
      if (kept.length) {
        const kIds = kept.map((x) => x.id);
        await exec(
          `UPDATE participant_requests SET status = 'n2_approved' WHERE id IN (${placeholders(kIds)})`,
          kIds,
          conn,
        );
      }
      finalItems = kept;
    } else {
      // Approbation finale N3 : exécution transactionnelle en masse !
      const budgetCode = data.budget_code || event.budget_code;
      await exec(
        `UPDATE request_batches
            SET status = 'approved', total_requests = ?, total_amount = ?,
                n3_decided_by = ?, n3_decision = 'approved', n3_opinion = ?, n3_budget_code = ?, n3_decided_at = ?
          WHERE id = ?`,
        [kept.length, totalKeptAmount, user.id, data.opinion, budgetCode, now, batch.id],
        conn,
      );
      if (kept.length) {
        const kIds = kept.map((x) => x.id);
        await exec(
          `UPDATE participant_requests
              SET status = 'approved', resolution_note = ?, resolved_by = ?, resolved_at = ?
            WHERE id IN (${placeholders(kIds)})`,
          [`Approuvé en lot (${batch.batch_code}) par Doyen (N2) & Directeur/Rectorat (N3) — Imputation ${budgetCode}`, user.id, now, ...kIds],
          conn,
        );
      }

      // Répercussion automatique sur les inscriptions liées pour exonérations approuvées
      for (const req of kept) {
        if (req.request_type === 'fee_waiver' && req.registration_id) {
          const reg = await one('SELECT * FROM registrations WHERE id = ? FOR UPDATE', [req.registration_id], conn);
          if (reg && reg.status === 'pending_payment') {
            const newAmt = Math.max(0, Number(reg.amount) - Number(req.requested_amount || 0));
            if (newAmt === 0) {
              const txRef = `EXO-${batch.batch_code}-${reg.id}`.slice(0, 40);
              await exec(
                `UPDATE registrations SET amount = 0, status = 'paid', transaction_ref = ?, paid_at = ? WHERE id = ?`,
                [txRef, now, reg.id],
                conn,
              );
              await exec(
                `INSERT INTO payment_attempts (registration_id, transaction_ref, gateway, amount, status, created_at, updated_at)
                 VALUES (?, ?, 'SATIM', 0, 'succeeded', ?, ?)`,
                [reg.id, txRef, now, now],
                conn,
              );
              regsToIssueDocs.push(reg.id);
            } else {
              await exec('UPDATE registrations SET amount = ? WHERE id = ?', [newAmt, reg.id], conn);
            }
          }
        }
      }
      finalItems = kept;
    }

    await audit({
      eventId: event.id,
      actorId: user.id,
      action: `request_batch.${level.toLowerCase()}_${data.decision}`,
      targetType: 'request_batch',
      targetId: batch.id,
      details: { batch_code: batch.batch_code, count: finalItems.length, excluded: excluded.length, opinion: data.opinion },
      ip,
    }, conn);
  });

  // Génération des reçus/badges après commit si exonération totale validée
  for (const regId of regsToIssueDocs) {
    try { await issuePaymentDocuments(regId); } catch { /* best effort */ }
  }

  // Notifications
  if (level === 'N2' && data.decision === 'approved') {
    const rectors = await query("SELECT id FROM users WHERE role = 'N3' AND is_active = 1");
    for (const r of rectors) {
      await notifyUser(
        r.id,
        `Lot approuvé par le Doyen (N2) — ${batchCode}`,
        `Le lot ${batchCode} (${finalItems.length} demande(s)) pour « ${event.title} » attend votre validation finale Directeur/Rectorat (N3).`,
        `/app.html#/events/${event.id}/requests`,
      );
    }
  } else if (level === 'N3' || data.decision === 'rejected') {
    await notifyUser(
      event.organizer_id,
      `Décision ${level} sur le lot ${batchCode} — ${event.title}`,
      `Le lot ${batchCode} (${finalItems.length} demande(s)) a été ${data.decision === 'approved' ? 'validé' : 'refusé'} par ${level}.\nAvis : ${data.opinion}`,
      `/app.html#/events/${event.id}/requests`,
    );
    if (level === 'N3' && data.decision === 'approved') {
      for (const item of finalItems) {
        await notify({
          userId: item.user_id,
          email: item.requester_email,
          subject: `Demande approuvée (${batchCode}) — ${event.title}`,
          body: `Votre demande « ${item.subject} » a été approuvée par le Doyen (N2) et le Directeur/Rectorat (N3).`,
        });
      }
    }
  }

  return { level, decision: data.decision, processed: finalItems.length };
}

/** Demandes déposées par un participant (session ou registration token) */
export async function listRegistrationRequests(regId) {
  return query(
    `SELECT id, request_type, subject, details, requested_amount, requires_dean_director,
            status, priority_score, resolution_note, created_at, resolved_at
       FROM participant_requests WHERE registration_id = ? ORDER BY created_at DESC`,
    [regId],
  );
}

/** Tous les lots en attente de signature N2/N3 sur les événements visibles (pour tableau de bord) */
export async function pendingBatchesForValidator(user) {
  if (!['N2', 'N3'].includes(user.role)) return [];
  if (user.role === 'N3') {
    return query(
      `SELECT b.*, e.title AS event_title, e.slug AS event_slug, en.name AS entity_name
         FROM request_batches b
         JOIN events e ON e.id = b.event_id
         JOIN entities en ON en.id = e.entity_id
        WHERE b.status = 'n2_approved'
        ORDER BY b.created_at DESC`,
    );
  }
  const ue = user.entity_id ? await one('SELECT id, type, faculty_id FROM entities WHERE id = ?', [user.entity_id]) : null;
  if (!ue) return [];
  const fid = ue.type === 'faculty' ? ue.id : ue.faculty_id;
  if (!fid) return [];
  return query(
    `SELECT b.*, e.title AS event_title, e.slug AS event_slug, en.name AS entity_name
       FROM request_batches b
       JOIN events e ON e.id = b.event_id
       JOIN entities en ON en.id = e.entity_id
      WHERE b.status = 'pending_n2' AND en.faculty_id = ?
      ORDER BY b.created_at DESC`,
    [fid],
  );
}
