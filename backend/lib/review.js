import { exec, nowSql, one, placeholders, query, toSqlDateTime, tx } from './db.js';
import { audit } from './audit.js';
import { notifyUser } from './notify.js';
import { computeAssignments } from './assignment.js';
import { conflict } from './errors.js';
import { buildReviewReport, ensureDocument } from './documents.js';
import { DECISION_LABELS } from './labels.js';
import { loadEvent } from './rbac.js';
import { invalidatePublic } from './cache.js';

/**
 * W2 étape 2 — À la clôture de l'appel, assignation automatique (CO-03).
 * Idempotent : ne complète que les soumissions qui n'ont pas encore N évaluateurs.
 */
export async function runAssignment(eventId, actorId = null, ip = null) {
  const event = await loadEvent(eventId);
  const subs = await query(
    `SELECT id, submitter_id FROM submissions WHERE event_id = ? AND status IN ('submitted','under_review')`,
    [eventId],
  );
  const reviewers = await query(
    `SELECT cm.user_id, cm.affiliation, u.email,
            (SELECT COUNT(*) FROM review_assignments ra JOIN submissions s2 ON s2.id = ra.submission_id
              WHERE ra.reviewer_id = cm.user_id AND s2.event_id = cm.event_id) AS load_count
       FROM committee_members cm JOIN users u ON u.id = cm.user_id
      WHERE cm.event_id = ? AND cm.role = 'reviewer' AND u.is_active = 1`,
    [eventId],
  );
  if (!subs.length) {
    await exec('UPDATE events SET assignment_done_at = ? WHERE id = ?', [nowSql(), eventId]);
    return { assigned: 0, shortfalls: [] };
  }
  const ids = subs.map((s) => s.id);
  const authors = await query(
    `SELECT submission_id, email, affiliation FROM submission_authors WHERE submission_id IN (${placeholders(ids)})`, ids,
  );
  const existing = await query(
    `SELECT submission_id, reviewer_id FROM review_assignments WHERE submission_id IN (${placeholders(ids)})`, ids,
  );
  const input = subs.map((s) => ({
    id: s.id,
    submitterId: s.submitter_id,
    authors: authors.filter((a) => a.submission_id === s.id),
    alreadyAssigned: existing.filter((e) => e.submission_id === s.id).map((e) => e.reviewer_id),
  }));
  const { assignments, shortfalls } = computeAssignments(
    input,
    reviewers.map((r) => ({ userId: r.user_id, email: r.email, affiliation: r.affiliation, load: Number(r.load_count) })),
    event.reviewers_per_submission,
  );

  const now = nowSql();
  await tx(async (conn) => {
    for (const a of assignments) {
      await exec(
        `INSERT INTO review_assignments (submission_id, reviewer_id, status, assigned_at, due_at) VALUES (?, ?, 'assigned', ?, ?)`,
        [a.submissionId, a.reviewerId, now, event.review_deadline],
        conn,
      );
      await audit({ eventId, actorId, action: 'submission.assigned', targetType: 'submission', targetId: a.submissionId, details: 'Évaluateur assigné (identité masquée)', ip }, conn);
    }
    await exec(`UPDATE submissions SET status = 'under_review' WHERE event_id = ? AND status = 'submitted'`, [eventId], conn);
    await exec('UPDATE events SET assignment_done_at = ? WHERE id = ?', [now, eventId], conn);
    await audit({ eventId, actorId, action: 'event.assignment_run', targetType: 'event', targetId: eventId, details: { assigned: assignments.length, shortfalls: shortfalls.length }, ip }, conn);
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

/** CO-06 / W2 étape 3 — Relance des évaluateurs en retard (ou proches de l'échéance) */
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

/** CO-04 — Vue évaluateur : liste blanche stricte de champs (aucun nom, aucune affiliation) */
export function toBlindSubmission(row) {
  return {
    assignment_id: row.assignment_id,
    submission_ref: row.number,
    event_title: row.event_title,
    theme: row.theme_title,
    title: row.title,
    abstract: row.abstract,
    keywords: row.keywords,
    version: row.current_version,
    review_status: row.review_status,
    due_at: row.due_at,
  };
}

/** CO-04 / CO-07 — Évaluations vues par l'auteur : aucun identifiant ni nom d'évaluateur */
export function toAuthorReviews(assignments, scores, criteria) {
  return assignments
    .filter((a) => a.status === 'completed')
    .map((a, i) => ({
      label: `Évaluation ${String.fromCharCode(65 + i)}`,
      overall_score: a.overall_score,
      comment_to_authors: a.comment_to_authors,
      scores: criteria.map((c) => ({
        criterion: c.label,
        weight: c.weight,
        score: scores.find((s) => s.assignment_id === a.id && s.criterion_id === c.id)?.score ?? null,
      })),
    }));
}

/** CO-06 / CO-07 — Décision du président + notification avec rapport anonymisé */
export async function decide(submissionId, decision, comment, actor, ip) {
  const sub = await one('SELECT * FROM submissions WHERE id = ?', [submissionId]);
  if (['accepted', 'rejected'].includes(sub.status)) throw conflict('Une décision définitive a déjà été rendue pour cette soumission.');
  if (sub.status === 'minor_revision') throw conflict("En attente de la version révisée de l'auteur.");
  if (sub.status === 'submitted') throw conflict("Les évaluateurs n'ont pas encore été assignés.");
  const now = nowSql();
  const status = decision; // accepted | rejected | minor_revision
  await exec(
    `UPDATE submissions SET decision = ?, status = ?, decision_comment = ?, decided_by = ?, decided_at = ? WHERE id = ?`,
    [decision, status, comment, actor.id, now, submissionId],
  );
  await audit({ eventId: sub.event_id, actorId: actor.id, action: `submission.decision.${decision}`, targetType: 'submission', targetId: submissionId, details: comment, ip });

  const event = await loadEvent(sub.event_id);
  const fresh = await one('SELECT * FROM submissions WHERE id = ?', [submissionId]);
  const criteria = await query('SELECT id, label, weight FROM review_criteria WHERE event_id = ? ORDER BY position, id', [sub.event_id]);
  const assignments = await query('SELECT * FROM review_assignments WHERE submission_id = ? ORDER BY id', [submissionId]);
  const scores = assignments.length
    ? await query(`SELECT * FROM review_scores WHERE assignment_id IN (${placeholders(assignments.map((a) => a.id))})`, assignments.map((a) => a.id))
    : [];
  const reviews = assignments.filter((a) => a.status === 'completed').map((a) => ({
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
    : decision === 'accepted' ? '\nMerci de déposer la version finale pour les actes depuis votre espace.' : '';
  await notifyUser(sub.submitter_id, `Décision : ${DECISION_LABELS[decision]} — ${sub.number}`,
    `La décision du comité scientifique pour « ${sub.title} » est : ${DECISION_LABELS[decision]}.` +
    `\nLe rapport d'évaluation anonymisé est disponible dans votre espace.${extra}`,
    `/app.html#/submissions/${submissionId}`);
  invalidatePublic();
  return { decision, report_id: report.id };
}
