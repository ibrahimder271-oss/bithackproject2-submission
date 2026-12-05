import { createHash } from 'node:crypto';
import { exec, nowSql, one, placeholders, query, tx } from './db.js';
import { audit, auditTrail } from './audit.js';
import { notifyUser } from './notify.js';
import { badRequest, conflict, forbidden, notFound } from './errors.js';
import { readPdfUpload, signedUrl, storeSubmissionPdf } from './storage.js';
import { submissionSchema, reviewSchema, countWords } from './validation.js';
import { weightedScore } from './assignment.js';
import { cfpState } from './events.js';
import { eventAccess, loadEvent, canDecide } from './rbac.js';
import { submissionTimeline } from './timeline.js';
import { toAuthorReviews, toBlindSubmission } from './review.js';

function parseAuthors(raw) {
  try {
    const v = JSON.parse(String(raw || '[]'));
    return Array.isArray(v) ? v : [];
  } catch {
    throw badRequest('Liste des auteurs invalide.');
  }
}

/** CO-10 (bonus) : taux de similarité simulé déterministe (3.0 % – 19.5 %) */
function simulatedSimilarity(sha256) {
  const byteVal = parseInt(String(sha256 || '00').slice(0, 4), 16) || 0;
  return Math.round((3 + (byteVal % 165) / 10) * 10) / 10;
}

/** CO-01 / CO-02 — Soumission en ligne (refusée hors période d'appel, max 300 mots, max 3/auteur principal) */
export async function createSubmission(user, event, form, ip) {
  if (cfpState(event) !== 'open') {
    throw conflict(cfpState(event) === 'upcoming' ? "L'appel à communications n'est pas encore ouvert." : 'La date limite de soumission est dépassée : soumission refusée.');
  }
  const data = submissionSchema.parse({
    title: form.get('title'),
    abstract: form.get('abstract'),
    keywords: form.get('keywords'),
    language: form.get('language') || 'fr',
    preferred_format: form.get('preferred_format') || 'oral',
    theme_id: form.get('theme_id'),
    authors: parseAuthors(form.get('authors')),
  });
  if (countWords(data.abstract) > 300) {
    throw badRequest('Le résumé ne doit pas dépasser 300 mots (RG-05).');
  }
  const theme = await one('SELECT id FROM themes WHERE id = ? AND event_id = ?', [data.theme_id, event.id]);
  if (!theme) throw badRequest("Thème inconnu pour cet événement.");
  const member = await one('SELECT role FROM committee_members WHERE event_id = ? AND user_id = ? AND committee = \'scientific\'', [event.id, user.id]);
  if (member) throw forbidden('Un membre du comité scientifique ne peut pas soumettre à cet événement.');

  const principalEmail = String(data.authors[0]?.email || user.email).toLowerCase();
  const existingCount = await one(
    `SELECT COUNT(DISTINCT s.id) AS n
       FROM submissions s
       LEFT JOIN submission_authors sa ON sa.submission_id = s.id AND sa.position = 1
      WHERE s.event_id = ? AND (s.submitter_id = ? OR LOWER(sa.email) = ?)`,
    [event.id, user.id, principalEmail],
  );
  if (Number(existingCount.n) >= 3) {
    throw conflict('Limite atteinte : 3 soumissions maximum par auteur principal pour un même événement (RG-05 / CO-02).');
  }

  if (!data.authors.some((a) => a.is_corresponding)) data.authors[0].is_corresponding = true;
  const file = await readPdfUpload(form.get('file'));
  const stored = await storeSubmissionPdf(file.buf);
  const similarity = simulatedSimilarity(file.sha256 || createHash('sha256').update(file.buf).digest('hex'));

  const now = nowSql();
  const result = await tx(async (conn) => {
    await one('SELECT id FROM events WHERE id = ? FOR UPDATE', [event.id], conn);
    const { n } = await one('SELECT COUNT(*) AS n FROM submissions WHERE event_id = ?', [event.id], conn);
    const number = `R6-${event.id}-${String(event.start_date || now).slice(0, 4)}-${String(Number(n) + 1).padStart(3, '0')}`;
    const res = await exec(
      `INSERT INTO submissions (event_id, number, submitter_id, theme_id, title, abstract, keywords, language, preferred_format, similarity_score, status, current_version, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted', 1, ?)`,
      [event.id, number, user.id, data.theme_id, data.title, data.abstract, data.keywords, data.language, data.preferred_format, similarity, now], conn,
    );
    const subId = res.insertId;
    for (const [i, a] of data.authors.entries()) {
      await exec(
        `INSERT INTO submission_authors (submission_id, position, full_name, email, affiliation, is_corresponding) VALUES (?, ?, ?, ?, ?, ?)`,
        [subId, i + 1, a.full_name, a.email, a.affiliation, a.is_corresponding ? 1 : 0], conn,
      );
    }
    await exec(
      `INSERT INTO submission_files (submission_id, version, kind, stored_name, anon_name, original_name, size_bytes, sha256, page_count, uploaded_at)
       VALUES (?, 1, 'initial', ?, ?, ?, ?, ?, ?, ?)`,
      [subId, stored.storedName, stored.anonName, file.originalName, file.size, file.sha256, file.pageCount, now], conn,
    );
    await audit({ eventId: event.id, actorId: user.id, action: 'submission.created', targetType: 'submission', targetId: subId, details: { number, similarity }, ip }, conn);
    return { id: subId, number, similarity_score: similarity };
  });
  await notifyUser(user.id, `Accusé de réception — soumission ${result.number}`,
    `Votre soumission « ${data.title} » a bien été reçue le ${now} (UTC) pour « ${event.title} ».\nNuméro de soumission : ${result.number}.`,
    `/app.html#/submissions/${result.id}`);
  await notifyUser(event.organizer_id, `Soumission reçue — ${result.number}`,
    `Une nouvelle communication (${result.number}) a été déposée pour « ${event.title} ».`,
    `/app.html#/events/${event.id}/submissions`);
  return { ...result, received_at: now };
}

/** CO-09 / PO-01 — Dépôt d'une version révisée (révision mineure) ou finale (acceptée) */
export async function addVersion(user, submissionId, form, ip) {
  const sub = await one('SELECT * FROM submissions WHERE id = ?', [submissionId]);
  if (!sub || sub.submitter_id !== user.id) throw notFound('Soumission introuvable.');
  let kind;
  if (sub.status === 'minor_revision') kind = 'revised';
  else if (sub.status === 'accepted') kind = 'final';
  else throw conflict("Aucun dépôt n'est attendu pour cette soumission.");
  const file = await readPdfUpload(form.get('file'));
  const stored = await storeSubmissionPdf(file.buf);
  const now = nowSql();
  const version = sub.current_version + 1;
  await tx(async (conn) => {
    await exec(
      `INSERT INTO submission_files (submission_id, version, kind, stored_name, anon_name, original_name, size_bytes, sha256, page_count, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [sub.id, version, kind, stored.storedName, stored.anonName, file.originalName, file.size, file.sha256, file.pageCount, now], conn,
    );
    if (kind === 'revised') {
      await exec(`UPDATE submissions SET current_version = ?, status = 'revised' WHERE id = ?`, [version, sub.id], conn);
    } else {
      await exec('UPDATE submissions SET current_version = ?, has_final = 1 WHERE id = ?', [version, sub.id], conn);
    }
    await audit({ eventId: sub.event_id, actorId: user.id, action: `submission.${kind}`, targetType: 'submission', targetId: sub.id, details: { version }, ip }, conn);
  });
  const chairs = await query(`SELECT user_id FROM committee_members WHERE event_id = ? AND role = 'chair'`, [sub.event_id]);
  const event = await loadEvent(sub.event_id);
  const targets = new Set([...chairs.map((c) => c.user_id), event.organizer_id]);
  for (const uid of targets) {
    await notifyUser(uid, `${kind === 'revised' ? 'Version révisée' : 'Version finale'} déposée — ${sub.number}`,
      `L'auteur a déposé la version ${version} (${kind === 'revised' ? 'révisée' : 'finale'}) de la soumission ${sub.number}.`,
      `/app.html#/events/${sub.event_id}/submissions`);
  }
  return { version, kind };
}

async function filesOf(submissionId) {
  return query(
    `SELECT id, version, kind, original_name, size_bytes, page_count, uploaded_at FROM submission_files WHERE submission_id = ? ORDER BY version`,
    [submissionId],
  );
}

export async function mySubmissions(user) {
  return query(
    `SELECT s.id, s.number, s.title, s.language, s.preferred_format, s.accepted_format, s.status, s.decision,
            s.created_at, s.current_version, s.has_final, e.title AS event_title, e.id AS event_id, t.title AS theme
       FROM submissions s JOIN events e ON e.id = s.event_id JOIN themes t ON t.id = s.theme_id
      WHERE s.submitter_id = ? ORDER BY s.created_at DESC`,
    [user.id],
  );
}

/**
 * Détail d'une soumission selon le point de vue :
 *  - auteur : tout sauf l'identité des évaluateurs et les commentaires confidentiels ;
 *  - président / organisateur : tout (auteurs ET évaluateurs + taux similarité) ;
 *  - évaluateur : refusé ici → il passe par /api/reviews (vue anonymisée).
 */
export async function submissionDetail(user, submissionId) {
  const sub = await one(
    `SELECT s.*, e.title AS event_title, t.title AS theme_title FROM submissions s
       JOIN events e ON e.id = s.event_id JOIN themes t ON t.id = s.theme_id WHERE s.id = ?`,
    [submissionId],
  );
  if (!sub) throw notFound('Soumission introuvable.');
  const event = await loadEvent(sub.event_id);
  const access = await eventAccess(user, event);
  const isAuthor = sub.submitter_id === user.id;
  const isManager = canDecide(access);
  if (!isAuthor && !isManager) throw notFound('Soumission introuvable.');

  const [authors, files, assignments, criteria, log] = await Promise.all([
    query('SELECT position, full_name, email, affiliation, is_corresponding FROM submission_authors WHERE submission_id = ? ORDER BY position', [sub.id]),
    filesOf(sub.id),
    query(
      `SELECT ra.*, u.full_name AS reviewer_name, cm.affiliation AS reviewer_affiliation
         FROM review_assignments ra JOIN users u ON u.id = ra.reviewer_id
         LEFT JOIN committee_members cm ON cm.user_id = ra.reviewer_id AND cm.event_id = ?
        WHERE ra.submission_id = ? ORDER BY ra.id`,
      [sub.event_id, sub.id],
    ),
    query('SELECT id, label, weight FROM review_criteria WHERE event_id = ? ORDER BY position, id', [sub.event_id]),
    auditTrail('submission', sub.id),
  ]);
  const scores = assignments.length
    ? await query(`SELECT * FROM review_scores WHERE assignment_id IN (${placeholders(assignments.map((a) => a.id))})`, assignments.map((a) => a.id))
    : [];
  const activeAssigns = assignments.filter((a) => a.status !== 'coi_declined');
  const completed = activeAssigns.filter((a) => a.status === 'completed').length;
  const timeline = submissionTimeline(sub, log, { assignedCount: activeAssigns.length, completedCount: completed });
  const report = sub.decision
    ? await one(`SELECT id FROM generated_documents WHERE type = 'review_report' AND target_type = 'submission' AND target_id = ?`, [sub.id])
    : null;

  const base = {
    id: sub.id, number: sub.number, event_id: sub.event_id, event_title: sub.event_title, theme: sub.theme_title,
    title: sub.title, abstract: sub.abstract, keywords: sub.keywords, language: sub.language,
    preferred_format: sub.preferred_format, accepted_format: sub.accepted_format, award: sub.award,
    status: sub.status, decision: sub.decision, decision_comment: sub.decision_comment,
    withdrawn_reason: sub.withdrawn_reason, decided_at: sub.decided_at, created_at: sub.created_at,
    current_version: sub.current_version, has_final: !!sub.has_final, asjp_doi: sub.asjp_doi,
    authors, files, timeline,
    report_document_id: report?.id ?? null,
    can_upload: isAuthor ? (sub.status === 'minor_revision' ? 'revised' : sub.status === 'accepted' ? 'final' : null) : null,
  };

  if (isManager) {
    return {
      ...base,
      similarity_score: sub.similarity_score,
      view: 'manager',
      reviews: assignments.map((a) => ({
        assignment_id: a.id, reviewer_name: a.reviewer_name, reviewer_affiliation: a.reviewer_affiliation,
        status: a.status, coi_reason: a.coi_reason, due_at: a.due_at, reminder_count: a.reminder_count,
        overall_score: a.overall_score, recommendation: a.recommendation,
        comment_to_authors: a.comment_to_authors, comment_confidential: a.comment_confidential, completed_at: a.completed_at,
        scores: criteria.map((c) => ({ criterion: c.label, weight: c.weight, score: scores.find((s) => s.assignment_id === a.id && s.criterion_id === c.id)?.score ?? null })),
      })),
      log,
    };
  }
  return {
    ...base,
    view: 'author',
    reviews: sub.decision ? toAuthorReviews(assignments, scores, criteria) : [],
    timeline: timeline.map((s) => ({ ...s, label: s.key === 'assigned' ? 'Évaluateurs assignés (anonymes)' : s.label })),
  };
}

/** Évaluateur : liste de ses assignations actives, anonymisées (CO-05) */
export async function myReviews(user) {
  const rows = await query(
    `SELECT ra.id AS assignment_id, ra.status AS review_status, ra.due_at, s.number, s.title, s.abstract, s.keywords,
            s.language, s.preferred_format, s.current_version, t.title AS theme_title, e.title AS event_title
       FROM review_assignments ra
       JOIN submissions s ON s.id = ra.submission_id
       JOIN themes t ON t.id = s.theme_id
       JOIN events e ON e.id = s.event_id
      WHERE ra.reviewer_id = ? AND ra.status <> 'coi_declined'
      ORDER BY ra.status = 'completed', ra.due_at`,
    [user.id],
  );
  return rows.map(toBlindSubmission);
}

async function ownAssignment(user, assignmentId) {
  const a = await one('SELECT * FROM review_assignments WHERE id = ?', [assignmentId]);
  if (!a || a.reviewer_id !== user.id || a.status === 'coi_declined') throw notFound('Évaluation introuvable.');
  return a;
}

export async function reviewDetail(user, assignmentId) {
  const a = await ownAssignment(user, assignmentId);
  const row = await one(
    `SELECT ra.id AS assignment_id, ra.status AS review_status, ra.due_at, s.id AS sid, s.event_id, s.number, s.title, s.abstract, s.keywords,
            s.language, s.preferred_format, s.current_version, t.title AS theme_title, e.title AS event_title
       FROM review_assignments ra JOIN submissions s ON s.id = ra.submission_id
       JOIN themes t ON t.id = s.theme_id JOIN events e ON e.id = s.event_id WHERE ra.id = ?`,
    [a.id],
  );
  const criteria = await query('SELECT id, label, weight FROM review_criteria WHERE event_id = ? ORDER BY position, id', [row.event_id]);
  const scores = await query('SELECT criterion_id, score FROM review_scores WHERE assignment_id = ?', [a.id]);
  const file = await one('SELECT id FROM submission_files WHERE submission_id = ? AND version = ?', [row.sid, row.current_version]);
  return {
    submission: toBlindSubmission(row),
    criteria,
    review: {
      scores, overall_score: a.overall_score, recommendation: a.recommendation,
      comment_to_authors: a.comment_to_authors, comment_confidential: a.comment_confidential, completed_at: a.completed_at,
    },
    file_url: file ? signedUrl('sub', file.id, 'anon') : null,
  };
}

/** CO-06 — Enregistrement de l'évaluation ; note globale calculée côté serveur */
export async function submitReview(user, assignmentId, body, ip) {
  const a = await ownAssignment(user, assignmentId);
  const sub = await one('SELECT * FROM submissions WHERE id = ?', [a.submission_id]);
  if (!['under_review', 'reviewed', 'revised'].includes(sub.status)) throw conflict('Cette soumission ne peut plus être évaluée.');
  const data = reviewSchema.parse(body);
  const criteria = await query('SELECT id, label, weight FROM review_criteria WHERE event_id = ? ORDER BY position, id', [sub.event_id]);
  const ids = new Set(criteria.map((c) => c.id));
  if (data.scores.length !== criteria.length || !data.scores.every((s) => ids.has(s.criterion_id))) {
    throw badRequest('Tous les critères doivent être notés, une seule fois chacun.');
  }
  const overall = weightedScore(data.scores, criteria);
  const now = nowSql();
  await tx(async (conn) => {
    await exec('DELETE FROM review_scores WHERE assignment_id = ?', [a.id], conn);
    for (const s of data.scores) {
      await exec('INSERT INTO review_scores (assignment_id, criterion_id, score) VALUES (?, ?, ?)', [a.id, s.criterion_id, s.score], conn);
    }
    await exec(
      `UPDATE review_assignments SET status = 'completed', overall_score = ?, recommendation = ?, comment_to_authors = ?, comment_confidential = ?, completed_at = ? WHERE id = ?`,
      [overall, data.recommendation, data.comment_to_authors, data.comment_confidential, now, a.id], conn,
    );
    const pending = await one(`SELECT COUNT(*) AS n FROM review_assignments WHERE submission_id = ? AND status = 'assigned'`, [sub.id], conn);
    if (Number(pending.n) === 0 && sub.status === 'under_review') {
      await exec(`UPDATE submissions SET status = 'reviewed' WHERE id = ?`, [sub.id], conn);
    }
    await audit({ eventId: sub.event_id, actorId: user.id, action: 'review.completed', targetType: 'submission', targetId: sub.id, details: { overall, recommendation: data.recommendation }, ip }, conn);
  });
  const event = await loadEvent(sub.event_id);
  const chairs = await query(`SELECT user_id FROM committee_members WHERE event_id = ? AND role = 'chair'`, [sub.event_id]);
  for (const c of chairs) {
    await notifyUser(c.user_id, `Évaluation rendue — ${sub.number}`, `Une évaluation (note ${overall}/10) a été rendue pour ${sub.number} (${event.title}).`,
      `/app.html#/events/${sub.event_id}/submissions`);
  }
  return { overall_score: overall };
}

/** CO-07 — Tableau de bord du président (avec détection de divergence et similarité CO-10) */
export async function chairDashboard(eventId) {
  const subs = await query(
    `SELECT s.id, s.number, s.title, s.language, s.preferred_format, s.accepted_format, s.award, s.similarity_score,
            s.status, s.decision, s.withdrawn_reason, s.current_version, s.has_final, t.title AS theme,
            (SELECT GROUP_CONCAT(DISTINCT sa.affiliation ORDER BY sa.affiliation SEPARATOR ' ; ') FROM submission_authors sa WHERE sa.submission_id = s.id) AS affiliations,
            (SELECT GROUP_CONCAT(sa.full_name ORDER BY sa.position SEPARATOR ', ') FROM submission_authors sa WHERE sa.submission_id = s.id) AS authors
       FROM submissions s JOIN themes t ON t.id = s.theme_id WHERE s.event_id = ? ORDER BY s.number`,
    [eventId],
  );
  const assigns = await query(
    `SELECT ra.id, ra.submission_id, ra.status, ra.overall_score, ra.recommendation, ra.due_at, ra.reminder_count, ra.last_reminded_at,
            u.full_name AS reviewer_name, cm.affiliation AS reviewer_affiliation
       FROM review_assignments ra JOIN submissions s ON s.id = ra.submission_id JOIN users u ON u.id = ra.reviewer_id
       LEFT JOIN committee_members cm ON cm.user_id = ra.reviewer_id AND cm.event_id = s.event_id AND cm.committee = 'scientific'
      WHERE s.event_id = ? AND ra.status <> 'coi_declined' ORDER BY ra.id`,
    [eventId],
  );
  const now = nowSql();
  const rows = subs.map((s) => {
    const list = assigns.filter((a) => a.submission_id === s.id);
    const done = list.filter((a) => a.status === 'completed');
    const avg = done.length ? Math.round((done.reduce((x, a) => x + Number(a.overall_score), 0) / done.length) * 100) / 100 : null;
    const scoreVals = done.map((a) => Number(a.overall_score));
    const recs = new Set(done.map((a) => a.recommendation).filter(Boolean));
    const spread = scoreVals.length >= 2 ? Math.max(...scoreVals) - Math.min(...scoreVals) : 0;
    const divergence = done.length >= 2 && (spread >= 2.5 || (recs.has('accept') && recs.has('reject')));
    return {
      ...s,
      reviews_total: list.length,
      reviews_done: done.length,
      average_score: avg,
      divergence,
      divergence_spread: Math.round(spread * 100) / 100,
      late: list.filter((a) => a.status === 'assigned' && a.due_at && a.due_at < now).length,
      reviewers: list.map((a) => ({
        name: a.reviewer_name, affiliation: a.reviewer_affiliation, status: a.status,
        score: a.overall_score, recommendation: a.recommendation,
        due_at: a.due_at, reminders: a.reminder_count,
      })),
    };
  });
  const total = assigns.length;
  const completed = assigns.filter((a) => a.status === 'completed').length;
  const reviewerLoad = {};
  for (const a of assigns) {
    reviewerLoad[a.reviewer_name] ??= { name: a.reviewer_name, affiliation: a.reviewer_affiliation, assigned: 0, done: 0 };
    reviewerLoad[a.reviewer_name].assigned++;
    if (a.status === 'completed') reviewerLoad[a.reviewer_name].done++;
  }
  return {
    progress: { total, completed, percent: total ? Math.round((completed / total) * 100) : 0 },
    submissions: rows,
    reviewers: Object.values(reviewerLoad),
  };
}
