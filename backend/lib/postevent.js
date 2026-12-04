import { exec, nowSql, one, query } from './db.js';
import { audit } from './audit.js';
import { notifyUser } from './notify.js';
import { conflict } from './errors.js';
import { buildFinalReport, buildProceedings, ensureDocument } from './documents.js';
import { archive as bibArchive } from './mocks/bib.js';
import { index as asjpIndex } from './mocks/asjp.js';
import { eventStats } from './events.js';
import { issueAllAttestations, eventIsOver } from './registrations.js';
import { loadEvent } from './rbac.js';
import { invalidatePublic } from './cache.js';

/** Communications acceptées + dernier fichier (version finale si déposée) */
async function acceptedPapers(eventId) {
  return query(
    `SELECT s.id, s.number, s.title, s.keywords, s.asjp_doi AS doi, f.stored_name, f.kind,
            (SELECT GROUP_CONCAT(sa.full_name ORDER BY sa.position SEPARATOR ', ') FROM submission_authors sa WHERE sa.submission_id = s.id) AS authors
       FROM submissions s
       JOIN submission_files f ON f.submission_id = s.id AND f.version = s.current_version
      WHERE s.event_id = ? AND s.status = 'accepted'
      ORDER BY s.number`,
    [eventId],
  );
}

/** Clôture de l'événement (W3 étape 4) : attestations aux présents */
export async function closeEvent(event, user, { demo = false } = {}, ip = null) {
  if (event.status !== 'validated') throw conflict("Seul un événement validé peut être clôturé.");
  if (!eventIsOver(event) && !demo) throw conflict("L'événement n'est pas encore terminé.");
  await exec(`UPDATE events SET status = 'closed', closed_at = ? WHERE id = ?`, [nowSql(), event.id]);
  await audit({ eventId: event.id, actorId: user.id, action: 'event.closed', targetType: 'event', targetId: event.id, ip });
  const fresh = await loadEvent(event.id);
  const issued = await issueAllAttestations(fresh);
  invalidatePublic();
  return { status: 'closed', attestations_issued: issued };
}

/** PO-01 — Livre d'actes */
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

/** PO-02 — Archivage BIB (API simulée) */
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

/** PO-03 — Transmission à ASJP / CERIST pour indexation (API simulée) */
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

/** PO-04 — Rapport final, envoyé à N2 et N3 */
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
