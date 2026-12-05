import { exec, nowSql, one, query } from './db.js';
import { audit } from './audit.js';
import { notifyUser } from './notify.js';
import { conflict } from './errors.js';
import {
  buildAbstractsBook, buildAttendanceSheetPdf, buildFinalReport, buildInvitationLetter,
  buildParticipantsListPdf, buildProceedings, buildProgramPdf, buildRoleAttestation, ensureDocument,
} from './documents.js';
import { archive as bibArchive } from './mocks/bib.js';
import { index as asjpIndex } from './mocks/asjp.js';
import { eventStats } from './events.js';
import { issueAllAttestations, eventIsOver } from './registrations.js';
import { loadEvent } from './rbac.js';
import { invalidatePublic } from './cache.js';

/** Communications acceptées + dernier fichier (version finale si déposée) */
async function acceptedPapers(eventId) {
  return query(
    `SELECT s.id, s.number, s.title, s.abstract, s.keywords, s.asjp_doi AS doi, f.stored_name, f.kind,
            (SELECT GROUP_CONCAT(sa.full_name ORDER BY sa.position SEPARATOR ', ') FROM submission_authors sa WHERE sa.submission_id = s.id) AS authors
       FROM submissions s
       JOIN submission_files f ON f.submission_id = s.id AND f.version = s.current_version
      WHERE s.event_id = ? AND s.status = 'accepted'
      ORDER BY s.number`,
    [eventId],
  );
}

async function programSessionsData(eventId) {
  const sessions = await query('SELECT * FROM program_sessions WHERE event_id = ? ORDER BY day, start_time', [eventId]);
  const items = await query(
    `SELECT pi.session_id, pi.submission_id, pi.speaker_id, pi.presenter_name, pi.delivery_mode, pi.start_time, pi.end_time,
            s.title AS sub_title, s.number AS sub_number, s.abstract, s.keywords,
            (SELECT GROUP_CONCAT(sa.full_name ORDER BY sa.position SEPARATOR ', ') FROM submission_authors sa WHERE sa.submission_id = s.id) AS authors,
            sp.talk_title AS speaker_title
       FROM program_items pi
       JOIN program_sessions ps ON ps.id = pi.session_id
       LEFT JOIN submissions s ON s.id = pi.submission_id
       LEFT JOIN invited_speakers sp ON sp.id = pi.speaker_id
      WHERE ps.event_id = ? AND ((pi.submission_id IS NOT NULL AND s.status = 'accepted') OR pi.speaker_id IS NOT NULL)
      ORDER BY pi.start_time`,
    [eventId],
  );
  const speakers = await query('SELECT * FROM invited_speakers WHERE event_id = ? ORDER BY id', [eventId]);
  return {
    speakers,
    sessions: sessions.map((s) => ({
      ...s,
      start_time: s.start_time.slice(0, 5),
      end_time: s.end_time.slice(0, 5),
      items: items.filter((i) => i.session_id === s.id).map((i) => ({
        submission_id: i.submission_id,
        number: i.speaker_id ? 'INVITÉ' : i.sub_number,
        title: i.speaker_id ? i.speaker_title : i.sub_title,
        presenter_name: i.presenter_name,
        authors: i.authors,
        abstract: i.abstract,
        keywords: i.keywords,
        delivery_mode: i.delivery_mode,
        is_speaker: !!i.speaker_id,
        start_time: i.start_time.slice(0, 5),
        end_time: i.end_time.slice(0, 5),
      })),
    })),
  };
}

/** Clôture de l'événement (W4) : délivre les 5 types d'attestations (RG-11) */
export async function closeEvent(event, user, { demo = false } = {}, ip = null) {
  if (event.status !== 'validated') throw conflict("Seul un événement validé peut être clôturé.");
  if (!eventIsOver(event) && !demo) throw conflict("L'événement n'est pas encore terminé.");
  await exec(`UPDATE events SET status = 'closed', closed_at = ? WHERE id = ?`, [nowSql(), event.id]);
  await audit({ eventId: event.id, actorId: user?.id ?? null, action: 'event.closed', targetType: 'event', targetId: event.id, ip });
  const fresh = await loadEvent(event.id);
  const issued = await issueAllAttestations(fresh);
  invalidatePublic();
  return { status: 'closed', attestations_issued: issued };
}

/** Clôture automatique des événements / séminaires dont la date de fin est dépassée -> génération auto des attestations avec cachet du Recteur */
export async function autoCloseEndedEvents() {
  const today = new Date().toISOString().slice(0, 10);
  const ended = await query(
    `SELECT id FROM events WHERE status = 'validated' AND end_date IS NOT NULL AND end_date < ?`,
    [today],
  );
  const results = [];
  for (const row of ended) {
    const ev = await loadEvent(row.id);
    if (!ev) continue;
    await exec(`UPDATE events SET status = 'closed', closed_at = COALESCE(closed_at, ?) WHERE id = ?`, [nowSql(), ev.id]);
    await audit({
      eventId: ev.id, actorId: null, action: 'event.closed',
      targetType: 'event', targetId: ev.id, details: 'Clôture automatique en fin de manifestation — attestations générées',
    });
    const fresh = await loadEvent(ev.id);
    const issued = await issueAllAttestations(fresh);
    results.push({ event_id: ev.id, slug: ev.slug, attestations_issued: issued });
  }
  if (results.length) invalidatePublic();
  return results;
}

/** PR-05 (Bonus) — Lettre d'invitation officielle PDF pour visa (Conférencier invité) */
export async function issueSpeakerInvitationLetter(event, speakerId, user, ip = null) {
  const speaker = await one('SELECT * FROM invited_speakers WHERE id = ? AND event_id = ?', [speakerId, event.id]);
  if (!speaker) throw conflict('Conférencier introuvable.');
  const doc = await ensureDocument(
    { type: 'invitation_letter', targetType: 'speaker', targetId: speaker.id, eventId: event.id, holderName: speaker.full_name, regenerate: true },
    (code) => buildInvitationLetter({ code, event, speaker }),
  );
  await audit({
    eventId: event.id, actorId: user.id, action: 'speaker.invitation_letter',
    targetType: 'speaker', targetId: speaker.id, ip,
  });
  return doc;
}

/** Bonus M6 — Attribution Prix meilleure communication / meilleur poster + certificat signé du Recteur */
export async function setSubmissionAward(event, submissionId, award, user, ip = null) {
  const sub = await one('SELECT * FROM submissions WHERE id = ? AND event_id = ?', [submissionId, event.id]);
  if (!sub) throw conflict('Soumission introuvable.');
  if (award && sub.status !== 'accepted') throw conflict('Seule une communication acceptée peut recevoir un prix.');
  await exec('UPDATE submissions SET award = ? WHERE id = ?', [award || null, sub.id]);
  let doc = null;
  if (award) {
    const firstAuthor = await one(
      'SELECT full_name, affiliation FROM submission_authors WHERE submission_id = ? ORDER BY is_corresponding DESC, position LIMIT 1',
      [sub.id],
    );
    const label = award === 'best_paper' ? 'Prix de la Meilleure Communication' : 'Prix du Meilleur Poster';
    doc = await ensureDocument(
      { type: 'award_attestation', targetType: 'submission', targetId: sub.id, eventId: event.id, holderName: firstAuthor?.full_name || 'Lauréat', regenerate: true },
      (code) => buildRoleAttestation({
        code, event, holderName: firstAuthor?.full_name || 'Lauréat', affiliation: firstAuthor?.affiliation || '',
        kind: 'award_attestation', title: sub.title, extra: label,
      }),
    );
    await notifyUser(sub.submitter_id, `Félicitations ! ${label} — ${event.title}`,
      `Votre communication « ${sub.title} » (${sub.number}) a reçu le ${label}. Votre certificat officiel avec cachet du Recteur est disponible.`,
      `/app.html#/submissions/${sub.id}`);
  }
  await audit({
    eventId: event.id, actorId: user.id, action: 'submission.award',
    targetType: 'submission', targetId: sub.id, details: { award }, ip,
  });
  invalidatePublic();
  return { award, document_id: doc?.id || null };
}

/** M6 (D-01, D-02, D-04) — Génération des éditions MVP : programme, livre des résumés, liste, feuille d'émargement */
export async function generateEditions(event, kind, user, ip) {
  const { sessions, speakers } = await programSessionsData(event.id);
  if (kind === 'program_pdf') {
    const doc = await ensureDocument(
      { type: 'program_pdf', targetType: 'event', targetId: event.id, eventId: event.id, holderName: event.title, regenerate: true },
      (code) => buildProgramPdf({ code, event, sessions, speakers }),
    );
    await audit({ eventId: event.id, actorId: user.id, action: 'event.edition_program', targetType: 'event', targetId: event.id, ip });
    return doc;
  }
  if (kind === 'abstracts_book') {
    const scheduledIds = new Set(sessions.flatMap((s) => s.items.map((i) => i.submission_id).filter(Boolean)));
    const papers = await acceptedPapers(event.id);
    const unscheduledPapers = papers.filter((p) => !scheduledIds.has(p.id));
    const doc = await ensureDocument(
      { type: 'abstracts_book', targetType: 'event', targetId: event.id, eventId: event.id, holderName: event.title, regenerate: true },
      (code) => buildAbstractsBook({ code, event, sessions, unscheduledPapers }),
    );
    await audit({ eventId: event.id, actorId: user.id, action: 'event.edition_abstracts', targetType: 'event', targetId: event.id, ip });
    return doc;
  }
  const registrations = await query(
    `SELECT full_name, institution, category, attendance_mode, status, present FROM registrations WHERE event_id = ? ORDER BY full_name`,
    [event.id],
  );
  if (kind === 'participants_list') {
    const doc = await ensureDocument(
      { type: 'participants_list', targetType: 'event', targetId: event.id, eventId: event.id, holderName: event.title, regenerate: true },
      (code) => buildParticipantsListPdf({ code, event, registrations }),
    );
    return doc;
  }
  if (kind === 'attendance_sheet') {
    const doc = await ensureDocument(
      { type: 'attendance_sheet', targetType: 'event', targetId: event.id, eventId: event.id, holderName: event.title, regenerate: true },
      (code) => buildAttendanceSheetPdf({ code, event, sessions, registrations }),
    );
    return doc;
  }
  throw conflict('Type d’édition inconnu.');
}

/** D-05 — Livre d'actes */
export async function generateProceedings(event, user, ip) {
  const papers = await acceptedPapers(event.id);
  if (!papers.length) throw conflict("Aucune communication acceptée : impossible de générer les actes.");
  const missingFinal = papers.filter((p) => p.kind !== 'final').length;
  const doc = await ensureDocument(
    { type: 'proceedings', targetType: 'event', targetId: event.id, eventId: event.id, holderName: event.title, regenerate: true },
    (code) => buildProceedings({ code, event, papers }),
  );
  await exec('UPDATE events SET proceedings_doc_id = ? WHERE id = ?', [doc.id, event.id]);
  await audit({ eventId: event.id, actorId: user.id, action: 'event.proceedings_generated', targetType: 'event', targetId: event.id, details: { papers: papers.length, missingFinal }, ip });
  return { document_id: doc.id, papers: papers.length, missing_final_versions: missingFinal };
}

/** D-05 — Archivage BIB (API simulée) */
export async function archiveToBib(event, user, ip) {
  if (!event.proceedings_doc_id) throw conflict("Générez d'abord le livre d'actes.");
  const papers = await acceptedPapers(event.id);
  const editors = (await query(
    `SELECT u.full_name FROM committee_members cm JOIN users u ON u.id = cm.user_id WHERE cm.event_id = ? AND cm.role = 'chair'`, [event.id],
  )).map((r) => r.full_name);
  const res = await bibArchive({
    title: event.title,
    year: String(event.start_date || nowSql()).slice(0, 4),
    editors: editors.length ? editors : [event.organizer_name],
    papers: papers.map((p) => ({ number: p.number, title: p.title, authors: p.authors })),
  });
  await exec('UPDATE events SET bib_reference = ? WHERE id = ?', [res.reference, event.id]);
  await audit({ eventId: event.id, actorId: user.id, action: 'event.bib_archived', targetType: 'event', targetId: event.id, details: res, ip });
  invalidatePublic();
  return res;
}

/** D-05 — Transmission à ASJP / CERIST pour indexation (API simulée) */
export async function sendToAsjp(event, user, ip) {
  if (!event.proceedings_doc_id) throw conflict("Générez d'abord le livre d'actes.");
  const papers = await acceptedPapers(event.id);
  const res = await asjpIndex({
    volumeTitle: `Actes — ${event.title}`,
    year: String(event.start_date || nowSql()).slice(0, 4),
    papers: papers.map((p) => ({ number: p.number, title: p.title, authors: p.authors, keywords: p.keywords })),
  });
  await exec('UPDATE events SET asjp_doi = ? WHERE id = ?', [res.volumeDoi, event.id]);
  for (const p of res.paperDois) await exec('UPDATE submissions SET asjp_doi = ? WHERE number = ?', [p.doi, p.number]);
  await audit({ eventId: event.id, actorId: user.id, action: 'event.asjp_indexed', targetType: 'event', targetId: event.id, details: { volumeDoi: res.volumeDoi }, ip });
  invalidatePublic();
  return res;
}

/** D-05 — Rapport final, envoyé à N2 et N3 */
export async function generateFinalReport(event, user, ip) {
  const fresh = await loadEvent(event.id);
  const stats = await eventStats(event.id);
  const doc = await ensureDocument(
    { type: 'final_report', targetType: 'event', targetId: event.id, eventId: event.id, holderName: event.title, regenerate: true },
    (code) => buildFinalReport({ code, event: fresh, stats }),
  );
  await exec('UPDATE events SET final_report_doc_id = ? WHERE id = ?', [doc.id, event.id]);
  await audit({ eventId: event.id, actorId: user.id, action: 'event.final_report', targetType: 'event', targetId: event.id, ip });
  const recipients = await query(
    `SELECT u.id FROM users u LEFT JOIN entities en ON en.id = u.entity_id
      WHERE u.is_active = 1 AND (u.role = 'N3' OR (u.role = 'N2' AND (en.id = ? OR en.faculty_id = ?)))`,
    [fresh.entity_faculty_id, fresh.entity_faculty_id],
  );
  for (const r of recipients) {
    await notifyUser(r.id, `Rapport final — ${event.title}`,
      `Le rapport final (bilans participatif, financier et scientifique) de « ${event.title} » est disponible.`,
      `/app.html#/events/${event.id}`);
  }
  return { document_id: doc.id, sent_to: recipients.length, stats };
}

export async function documentById(id) {
  return one('SELECT * FROM generated_documents WHERE id = ?', [id]);
}
