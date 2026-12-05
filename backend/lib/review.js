import { exec, nowSql, one, placeholders, query, toSqlDateTime, tx } from './db.js';
import { audit } from './audit.js';
import { notifyUser } from './notify.js';
import { computeAssignments, computeRecommendedAssignments } from './assignment.js';
import { badRequest, conflict, notFound } from './errors.js';
import { normalizeInstitution } from './validation.js';
import { buildReviewReport, ensureDocument } from './documents.js';
import { DECISION_LABELS } from './labels.js';
import { loadEvent } from './rbac.js';
import { invalidatePublic } from './cache.js';

/**
 * W2 étape 2 — À la clôture de l'appel, assignation automatique (CO-03).
 * Idempotent : ne complète que les soumissions qui n'ont pas encore N évaluateurs actifs.
 */
async function loadAssignmentContext(eventId) {
  const event = await loadEvent(eventId);
  const subs = await query(
    `SELECT s.id, s.number, s.title, s.abstract, s.keywords, s.submitter_id, s.status, th.title AS theme_title
       FROM submissions s
       LEFT JOIN themes th ON th.id = s.theme_id
      WHERE s.event_id = ? AND s.status IN ('submitted','under_review')`,
    [eventId],
  );
  const reviewers = await query(
    `SELECT cm.user_id, cm.affiliation, COALESCE(cm.specialty, u.specialty) AS specialty, u.full_name, u.email,
            (SELECT COUNT(*) FROM review_assignments ra JOIN submissions s2 ON s2.id = ra.submission_id
              WHERE ra.reviewer_id = cm.user_id AND s2.event_id = cm.event_id AND ra.status <> 'coi_declined') AS load_count
       FROM committee_members cm JOIN users u ON u.id = cm.user_id
      WHERE cm.event_id = ? AND cm.committee = 'scientific' AND cm.role = 'reviewer' AND u.is_active = 1`,
    [eventId],
  );
  if (!subs.length) return { event, subs: [], reviewers, authors: [], allAssigns: [] };
  const ids = subs.map((s) => s.id);
  const [authors, allAssigns] = await Promise.all([
    query(`SELECT submission_id, email, affiliation FROM submission_authors WHERE submission_id IN (${placeholders(ids)})`, ids),
    query(`SELECT submission_id, reviewer_id, status FROM review_assignments WHERE submission_id IN (${placeholders(ids)})`, ids),
  ]);
  return { event, subs, reviewers, authors, allAssigns };
}

/** Prévisualisation des recommandations par spécialité (sans aucune écriture : le superviseur/organisateur a le dernier mot) */
export async function getAssignmentRecommendations(eventId) {
  const { event, subs, reviewers, authors, allAssigns } = await loadAssignmentContext(eventId);
  if (!subs.length) return { submissions: [], shortfalls: [], requires_approval: false };

  const eventContext = `${event.title} ${event.description || ''}`;
  const eligibleInput = subs.map((s) => {
    const subRows = allAssigns.filter((e) => e.submission_id === s.id);
    const activeIds = subRows.filter((e) => e.status !== 'coi_declined').map((e) => e.reviewer_id);
    return {
      id: s.id,
      number: s.number,
      title: s.title,
      theme: s.theme_title || '',
      keywords: s.keywords || '',
      abstract: s.abstract || '',
      submitterId: s.submitter_id,
      authors: authors.filter((a) => a.submission_id === s.id),
      alreadyAssigned: subRows.map((e) => e.reviewer_id),
      activeAssigned: activeIds,
    };
  }).filter((s) => s.activeAssigned.length < event.reviewers_per_submission);

  if (!eligibleInput.length) return { submissions: [], shortfalls: [], requires_approval: false };

  const { assignments, candidatesBySubmission, shortfalls } = computeRecommendedAssignments(
    eligibleInput,
    reviewers.map((r) => ({ userId: r.user_id, name: r.full_name, email: r.email, affiliation: r.affiliation, specialty: r.specialty, load: Number(r.load_count) })),
    event.reviewers_per_submission,
    eventContext,
  );

  return {
    requires_approval: true,
    reviewers_per_submission: event.reviewers_per_submission,
    submissions: eligibleInput.map((s) => ({
      submission_id: s.id,
      number: s.number,
      title: s.title,
      theme: s.theme,
      keywords: s.keywords,
      needed: Math.max(0, event.reviewers_per_submission - s.activeAssigned.length),
      already_assigned: s.activeAssigned,
      recommended_ids: assignments.filter((a) => a.submissionId === s.id).map((a) => a.reviewerId),
      candidates: candidatesBySubmission.get(s.id) || [],
    })),
    shortfalls,
  };
}

/**
 * W2 étape 2 — Affectation finale approuvée par l'organisateur/superviseur (avec recommandations intelligentes).
 * Idempotent et vérifie strictement les règles anti-COI CO-03 même en choix manuel.
 */
export async function runAssignment(eventId, actorId = null, ip = null, approvedAssignments = null) {
  const { event, subs, reviewers, authors, allAssigns } = await loadAssignmentContext(eventId);
  if (!subs.length) {
    await exec('UPDATE events SET assignment_done_at = ? WHERE id = ?', [nowSql(), eventId]);
    return { assigned: 0, shortfalls: [] };
  }

  const eventContext = `${event.title} ${event.description || ''}`;
  const reviewerMap = new Map(reviewers.map((r) => [r.user_id, {
    userId: r.user_id, name: r.full_name, email: r.email, affiliation: r.affiliation,
    inst: normalizeInstitution(r.affiliation), specialty: r.specialty, load: Number(r.load_count),
  }]));
  const subMap = new Map(subs.map((s) => [s.id, s]));

  let assignments = [];
  let shortfalls = [];

  if (Array.isArray(approvedAssignments) && approvedAssignments.length) {
    for (const item of approvedAssignments) {
      const sub = subMap.get(item.submission_id);
      if (!sub) throw badRequest(`Soumission #${item.submission_id} invalide pour cet événement.`);
      const subAuthors = authors.filter((a) => a.submission_id === sub.id);
      const insts = new Set(subAuthors.map((a) => normalizeInstitution(a.affiliation)));
      const emails = new Set(subAuthors.map((a) => String(a.email || '').toLowerCase()));
      const taken = new Set(allAssigns.filter((e) => e.submission_id === sub.id).map((e) => e.reviewer_id));

      for (const revId of item.reviewer_ids) {
        if (taken.has(revId)) continue;
        const r = reviewerMap.get(revId);
        if (!r) throw badRequest(`L'évaluateur #${revId} n'est pas membre actif du comité scientifique.`);
        if (r.userId === sub.submitter_id || emails.has(String(r.email || '').toLowerCase()) || insts.has(r.inst)) {
          throw conflict(`Conflit d'intérêt (CO-03) : ${r.name} ne peut pas évaluer ${sub.number}.`);
        }
        taken.add(revId);
        assignments.push({ submissionId: sub.id, reviewerId: revId });
      }
    }
  } else {
    const eligibleInput = subs.map((s) => {
      const subRows = allAssigns.filter((e) => e.submission_id === s.id);
      const activeCount = subRows.filter((e) => e.status !== 'coi_declined').length;
      return {
        id: s.id,
        title: s.title,
        theme: s.theme_title || '',
        keywords: s.keywords || '',
        abstract: s.abstract || '',
        submitterId: s.submitter_id,
        authors: authors.filter((a) => a.submission_id === s.id),
        alreadyAssigned: subRows.map((e) => e.reviewer_id),
        activeCount,
      };
    }).filter((s) => s.activeCount < event.reviewers_per_submission);

    if (!eligibleInput.length) {
      await exec('UPDATE events SET assignment_done_at = COALESCE(assignment_done_at, ?) WHERE id = ?', [nowSql(), eventId]);
      return { assigned: 0, shortfalls: [] };
    }

    const res = computeRecommendedAssignments(
      eligibleInput,
      reviewers.map((r) => ({ userId: r.user_id, name: r.full_name, email: r.email, affiliation: r.affiliation, specialty: r.specialty, load: Number(r.load_count) })),
      event.reviewers_per_submission,
      eventContext,
    );
    assignments = res.assignments;
    shortfalls = res.shortfalls;
    for (const s of eligibleInput) {
      const need = Math.max(0, event.reviewers_per_submission - s.activeCount);
      const got = assignments.filter((a) => a.submissionId === s.id);
      if (got.length < need) {
        const taken = new Set([...s.alreadyAssigned, ...got.map((a) => a.reviewerId)]);
        const extra = computeRecommendedAssignments(
          [{ ...s, alreadyAssigned: [...taken] }],
          reviewers.filter((r) => !taken.has(r.user_id)).map((r) => ({
            userId: r.user_id, name: r.full_name, email: r.email, affiliation: r.affiliation, specialty: r.specialty,
            load: Number(r.load_count) + assignments.filter((a) => a.reviewerId === r.user_id).length,
          })),
          need - got.length + taken.size,
          eventContext,
        );
        assignments.push(...extra.assignments.slice(0, need - got.length));
      }
    }
  }

  const now = nowSql();
  await tx(async (conn) => {
    for (const a of assignments) {
      await exec(
        `INSERT INTO review_assignments (submission_id, reviewer_id, status, assigned_at, due_at) VALUES (?, ?, 'assigned', ?, ?)`,
        [a.submissionId, a.reviewerId, now, event.review_deadline],
        conn,
      );
      await audit({ eventId, actorId, action: 'submission.assigned', targetType: 'submission', targetId: a.submissionId, details: 'Évaluateur assigné après approbation (identité masquée)', ip }, conn);
    }
    await exec(`UPDATE submissions SET status = 'under_review' WHERE event_id = ? AND status = 'submitted' AND id IN (SELECT submission_id FROM review_assignments WHERE status = 'assigned')`, [eventId], conn);
    await exec('UPDATE events SET assignment_done_at = ? WHERE id = ?', [now, eventId], conn);
    await audit({ eventId, actorId, action: 'event.assignment_run', targetType: 'event', targetId: eventId, details: { assigned: assignments.length, shortfalls: shortfalls.length, approved_by: actorId }, ip }, conn);
  });

  const perReviewer = new Map();
  for (const a of assignments) perReviewer.set(a.reviewerId, (perReviewer.get(a.reviewerId) || 0) + 1);
  for (const [reviewerId, count] of perReviewer) {
    await notifyUser(reviewerId, `Nouvelles évaluations — ${event.title}`,
      `${count} soumission(s) vous ont été assignées (évaluation en double aveugle). Date limite : ${event.review_deadline || 'voir la plateforme'} (UTC).`,
      '/app.html#/reviews');
  }
  return { assigned: assignments.length, shortfalls };
}

/** CO-04 / RG-06 — Déclaration de conflit d'intérêt par un évaluateur et remplacement automatique */
export async function declareCoi(user, assignmentId, reason, ip = null) {
  const a = await one('SELECT * FROM review_assignments WHERE id = ?', [assignmentId]);
  if (!a || a.reviewer_id !== user.id) throw notFound('Évaluation introuvable.');
  if (a.status !== 'assigned') throw conflict("Cette évaluation ne peut plus faire l'objet d'un conflit d'intérêt.");

  const sub = await one('SELECT * FROM submissions WHERE id = ?', [a.submission_id]);
  const event = await loadEvent(sub.event_id);

  await exec(
    `UPDATE review_assignments SET status = 'coi_declined', coi_reason = ? WHERE id = ?`,
    [reason || 'Conflit d’intérêt déclaré', a.id],
  );
  await audit({
    eventId: sub.event_id, actorId: user.id, action: 'review.coi_declared',
    targetType: 'submission', targetId: sub.id, details: { reason: reason || 'COI' }, ip,
  });

  // Remplacement automatique sans intervention humaine
  const reviewers = await query(
    `SELECT cm.user_id, cm.affiliation, u.email,
            (SELECT COUNT(*) FROM review_assignments ra JOIN submissions s2 ON s2.id = ra.submission_id
              WHERE ra.reviewer_id = cm.user_id AND s2.event_id = cm.event_id AND ra.status <> 'coi_declined') AS load_count
       FROM committee_members cm JOIN users u ON u.id = cm.user_id
      WHERE cm.event_id = ? AND cm.committee = 'scientific' AND cm.role = 'reviewer' AND u.is_active = 1`,
    [sub.event_id],
  );
  const authors = await query('SELECT email, affiliation FROM submission_authors WHERE submission_id = ?', [sub.id]);
  const existing = await query('SELECT reviewer_id FROM review_assignments WHERE submission_id = ?', [sub.id]);
  const excludedIds = existing.map((e) => e.reviewer_id);

  const { assignments } = computeAssignments(
    [{ id: sub.id, submitterId: sub.submitter_id, authors, alreadyAssigned: excludedIds }],
    reviewers.map((r) => ({ userId: r.user_id, email: r.email, affiliation: r.affiliation, load: Number(r.load_count) })),
    excludedIds.length + 1,
  );

  let replaced = false;
  if (assignments.length > 0) {
    const replacement = assignments[0];
    const now = nowSql();
    await exec(
      `INSERT INTO review_assignments (submission_id, reviewer_id, status, assigned_at, due_at) VALUES (?, ?, 'assigned', ?, ?)`,
      [sub.id, replacement.reviewerId, now, event.review_deadline],
    );
    await audit({
      eventId: sub.event_id, actorId: null, action: 'submission.assigned',
      targetType: 'submission', targetId: sub.id, details: 'Remplacement automatique suite à COI (identité masquée)', ip,
    });
    await notifyUser(replacement.reviewerId, `Nouvelle évaluation assignée — ${event.title}`,
      `Une soumission vous a été assignée automatiquement suite à un remplacement (double aveugle).`,
      '/app.html#/reviews');
    replaced = true;
  } else {
    const chairs = await query(`SELECT user_id FROM committee_members WHERE event_id = ? AND role = 'chair'`, [sub.event_id]);
    for (const c of chairs) {
      await notifyUser(c.user_id, `Alerte remplacement COI — ${sub.number}`,
        `Un évaluateur a déclaré un conflit d'intérêt sur ${sub.number}, mais aucun remplaçant éligible n'est disponible.`,
        `/app.html#/events/${sub.event_id}/submissions`);
    }
  }
  return { coi_recorded: true, replaced };
}

/** CO-07 / W2 étape 3 — Relance des évaluateurs en retard (ou proches de l'échéance) */
export async function remindLateReviewers(eventId = null, { force = false, actorId = null } = {}) {
  const soon = toSqlDateTime(Date.now() + 2 * 24 * 3600 * 1000);
  const lastLimit = toSqlDateTime(Date.now() - 24 * 3600 * 1000);
  const rows = await query(
    `SELECT ra.id, ra.reviewer_id, ra.due_at, s.number, s.event_id, e.title
       FROM review_assignments ra
       JOIN submissions s ON s.id = ra.submission_id
       JOIN events e ON e.id = s.event_id
      WHERE ra.status = 'assigned'
        AND (? IS NULL OR s.event_id = ?)
        AND (ra.due_at IS NULL OR ra.due_at <= ? OR ? = 1)
        AND (ra.last_reminded_at IS NULL OR ra.last_reminded_at <= ? OR ? = 1)`,
    [eventId, eventId, soon, force ? 1 : 0, lastLimit, force ? 1 : 0],
  );
  const now = nowSql();
  for (const r of rows) {
    await exec('UPDATE review_assignments SET reminder_count = reminder_count + 1, last_reminded_at = ? WHERE id = ?', [now, r.id]);
    const late = r.due_at && r.due_at < now;
    await notifyUser(r.reviewer_id, `Relance : évaluation ${late ? 'en retard' : 'à rendre'} — ${r.title}`,
      `L'évaluation de la soumission ${r.number} ${late ? 'est en retard' : 'arrive à échéance'} (échéance : ${r.due_at || '—'} UTC). Merci de la compléter.`,
      `/app.html#/reviews/${r.id}`);
    await audit({ eventId: r.event_id, actorId, action: 'review.reminded', targetType: 'submission', targetId: null, details: { assignment: r.id } });
  }
  return { reminded: rows.length };
}

/** RG-08 / PR-03 — Rappel à J-7 et retrait automatique du programme si aucun auteur n'est inscrit/payé */
export async function enforceAuthorRegistrations(eventId = null, { force = false, actorId = null } = {}) {
  const events = await query(
    `SELECT id, title, slug, organizer_id, start_date, author_reg_deadline
       FROM events
      WHERE status = 'validated' AND (? IS NULL OR id = ?)`,
    [eventId, eventId],
  );
  const today = new Date().toISOString().slice(0, 10);
  let reminded = 0;
  let withdrawn = 0;

  for (const ev of events) {
    const deadline = ev.author_reg_deadline || (ev.start_date ? new Date(Date.parse(`${ev.start_date}T00:00:00Z`) - 15 * 86400000).toISOString().slice(0, 10) : null);
    if (!deadline && !force) continue;
    const reminderFrom = deadline ? new Date(Date.parse(`${deadline}T00:00:00Z`) - 7 * 86400000).toISOString().slice(0, 10) : null;
    const pastDeadline = (deadline && today >= deadline) || force;
    const inReminderWindow = !pastDeadline && reminderFrom && today >= reminderFrom;
    if (!pastDeadline && !inReminderWindow) continue;

    const accepted = await query(`SELECT id, number, title, submitter_id FROM submissions WHERE event_id = ? AND status = 'accepted'`, [ev.id]);
    if (!accepted.length) continue;

    const paidRegs = await query(`SELECT LOWER(email) AS email, user_id FROM registrations WHERE event_id = ? AND status = 'paid'`, [ev.id]);
    const paidEmails = new Set(paidRegs.map((r) => r.email));
    const paidUserIds = new Set(paidRegs.map((r) => r.user_id).filter(Boolean));

    for (const sub of accepted) {
      const authors = await query('SELECT LOWER(email) AS email FROM submission_authors WHERE submission_id = ?', [sub.id]);
      const hasPaidAuthor = paidUserIds.has(sub.submitter_id) || authors.some((a) => paidEmails.has(a.email));
      if (hasPaidAuthor) continue;

      if (pastDeadline) {
        const now = nowSql();
        await tx(async (conn) => {
          await exec(
            `UPDATE submissions SET status = 'withdrawn', withdrawn_reason = ?, withdrawn_at = ? WHERE id = ?`,
            ['Aucun auteur inscrit et payé avant la date limite (RG-08).', now, sub.id], conn,
          );
          await exec('DELETE FROM program_items WHERE submission_id = ?', [sub.id], conn);
          await audit({
            eventId: ev.id, actorId, action: 'submission.withdrawn', targetType: 'submission', targetId: sub.id,
            details: 'Retrait automatique RG-08 (aucun auteur inscrit/payé)',
          }, conn);
        });
        await notifyUser(sub.submitter_id, `Retrait du programme (RG-08) — ${sub.number}`,
          `Aucun auteur n'étant inscrit et payé avant le ${deadline || today}, la communication « ${sub.title} » a été retirée du programme et du livre des résumés de « ${ev.title} ».`,
          `/app.html#/submissions/${sub.id}`);
        await notifyUser(ev.organizer_id, `Communication retirée (RG-08) — ${sub.number}`,
          `La communication ${sub.number} (« ${sub.title} ») a été retirée automatiquement (aucun auteur inscrit et payé).`,
          `/app.html#/events/${ev.id}/submissions`);
        withdrawn++;
      } else if (inReminderWindow) {
        const alreadyReminded = await one(
          `SELECT id FROM audit_log WHERE action = 'submission.reg_reminder' AND target_type = 'submission' AND target_id = ?`, [sub.id],
        );
        if (!alreadyReminded) {
          await audit({ eventId: ev.id, actorId, action: 'submission.reg_reminder', targetType: 'submission', targetId: sub.id, details: `Échéance ${deadline}` });
          await notifyUser(sub.submitter_id, `Rappel d'inscription obligatoire (RG-08) — ${sub.number}`,
            `Pour maintenir « ${sub.title} » au programme de « ${ev.title} », au moins un auteur doit s'inscrire et payer avant le ${deadline}.`,
            `/register.html?event=${encodeURIComponent(ev.slug)}`);
          await notifyUser(ev.organizer_id, `Rappel RG-08 envoyé — ${sub.number}`,
            `Un rappel d'inscription obligatoire a été envoyé pour la communication acceptée ${sub.number}.`,
            `/app.html#/events/${ev.id}/submissions`);
          reminded++;
        }
      }
    }
  }
  if (withdrawn > 0) invalidatePublic();
  return { reminded, withdrawn };
}

/** CO-05 — Vue évaluateur : liste blanche stricte de champs (aucun nom, aucune affiliation) */
export function toBlindSubmission(row) {
  return {
    assignment_id: row.assignment_id,
    submission_ref: row.number,
    event_title: row.event_title,
    theme: row.theme_title,
    title: row.title,
    abstract: row.abstract,
    keywords: row.keywords,
    language: row.language || 'fr',
    preferred_format: row.preferred_format || 'oral',
    version: row.current_version,
    review_status: row.review_status,
    due_at: row.due_at,
  };
}

/** CO-05 / CO-08 — Évaluations vues par l'auteur : aucun identifiant ni nom d'évaluateur */
export function toAuthorReviews(assignments, scores, criteria) {
  return assignments
    .filter((a) => a.status === 'completed')
    .map((a, i) => ({
      label: `Évaluation ${String.fromCharCode(65 + i)}`,
      overall_score: a.overall_score,
      recommendation: a.recommendation,
      comment_to_authors: a.comment_to_authors,
      scores: criteria.map((c) => ({
        criterion: c.label,
        weight: c.weight,
        score: scores.find((s) => s.assignment_id === a.id && s.criterion_id === c.id)?.score ?? null,
      })),
    }));
}

/** CO-07 / CO-08 — Décision du président + notification avec rapport anonymisé */
export async function decide(submissionId, decision, comment, actor, ip, acceptedFormat = null) {
  const sub = await one('SELECT * FROM submissions WHERE id = ?', [submissionId]);
  if (['accepted', 'rejected', 'withdrawn'].includes(sub.status)) throw conflict('Une décision définitive a déjà été rendue pour cette soumission.');
  if (sub.status === 'minor_revision') throw conflict("En attente de la version révisée de l'auteur.");
  if (sub.status === 'submitted') throw conflict("Les évaluateurs n'ont pas encore été assignés.");
  const now = nowSql();
  const status = decision;
  const finalFmt = decision === 'accepted' ? (acceptedFormat || sub.preferred_format || 'oral') : null;
  await exec(
    `UPDATE submissions SET decision = ?, accepted_format = ?, status = ?, decision_comment = ?, decided_by = ?, decided_at = ? WHERE id = ?`,
    [decision, finalFmt, status, comment, actor.id, now, submissionId],
  );
  await audit({ eventId: sub.event_id, actorId: actor.id, action: `submission.decision.${decision}`, targetType: 'submission', targetId: submissionId, details: comment, ip });

  const event = await loadEvent(sub.event_id);
  const fresh = await one('SELECT * FROM submissions WHERE id = ?', [submissionId]);
  const criteria = await query('SELECT id, label, weight FROM review_criteria WHERE event_id = ? ORDER BY position, id', [sub.event_id]);
  const assignments = await query('SELECT * FROM review_assignments WHERE submission_id = ? AND status = \'completed\' ORDER BY id', [submissionId]);
  const scores = assignments.length
    ? await query(`SELECT * FROM review_scores WHERE assignment_id IN (${placeholders(assignments.map((a) => a.id))})`, assignments.map((a) => a.id))
    : [];
  const reviews = assignments.map((a) => ({
    overall_score: a.overall_score,
    comment_to_authors: a.comment_to_authors,
    scores: scores.filter((s) => s.assignment_id === a.id),
  }));
  const report = await ensureDocument(
    { type: 'review_report', targetType: 'submission', targetId: submissionId, eventId: sub.event_id, holderName: null, regenerate: true },
    (code) => buildReviewReport({ code, submission: fresh, event, reviews, criteria }),
  );

  const extra = decision === 'minor_revision'
    ? '\nVous pouvez déposer une version révisée depuis votre espace.'
    : decision === 'accepted' ? `\nFormat retenu : ${finalFmt}. Merci de déposer la version finale pour les actes et de vous inscrire avant le ${event.author_reg_deadline || 'délai indiqué'} (RG-08).` : '';
  await notifyUser(sub.submitter_id, `Décision : ${DECISION_LABELS[decision]} — ${sub.number}`,
    `La décision du comité scientifique pour « ${sub.title} » est : ${DECISION_LABELS[decision]}.` +
    `\nLe rapport d'évaluation anonymisé est disponible dans votre espace.${extra}`,
    `/app.html#/submissions/${submissionId}`);
  invalidatePublic();
  return { decision, accepted_format: finalFmt, report_id: report.id };
}
