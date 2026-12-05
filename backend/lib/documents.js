import { Buffer } from 'node:buffer';
import PDFDocumentKit from 'pdfkit';
import QRCode from 'qrcode';
import { PDFDocument as PdfLibDocument } from 'pdf-lib';
import { config } from './config.js';
import { exec, nowSql, one } from './db.js';
import { randomCode } from './tokens.js';
import { storeGenerated, readStored } from './storage.js';
import { CATEGORY_LABELS, DECISION_LABELS, EVENT_TYPE_LABELS, FORMAT_LABELS, eventTypeLabel, formatDate, formatDateTime, formatMoney } from './labels.js';

/**
 * Documents PDF générés (M6 D-01 … D-05, RG-11) :
 * reçu, badge, attestations (participation, communication, évaluateur, comité d'org, bénévole),
 * programme PDF, livre des résumés, liste des participants, feuille d'émargement,
 * rapport d'évaluation anonymisé, livre d'actes, rapport final.
 */

const BRAND = '#0b5e7a';
const INK = '#1b2430';
const MUTED = '#5b6675';
const WIN_ANSI_UNSUPPORTED = new RegExp(`[^${String.fromCharCode(0)}-\u00FFŒœŠšŸŽž€]`, 'g');

export function verificationUrl(code) {
  return `${config().appUrl}/verify.html?code=${encodeURIComponent(code)}`;
}

function qrPng(text) {
  return QRCode.toBuffer(text, { errorCorrectionLevel: 'M', margin: 1, width: 360 });
}

function t(s) {
  return String(s ?? '')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-').replace(/…/g, '...')
    .replace(/[\u202F\u00A0]/g, ' ')
    .replace(WIN_ANSI_UNSUPPORTED, '?');
}

function render(options, draw) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocumentKit({ ...options, info: { Title: options.title || 'Document', Producer: 'PUI R6', Creator: 'PUI R6' } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    Promise.resolve(draw(doc)).then(() => doc.end()).catch(reject);
  });
}

function header(doc, title, subtitle) {
  doc.rect(0, 0, doc.page.width, 70).fill(BRAND);
  doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(16).text(t(title), 50, 22, { width: doc.page.width - 100 });
  if (subtitle) doc.font('Helvetica').fontSize(9).text(t(subtitle), 50, 44, { width: doc.page.width - 100 });
  doc.fillColor(INK).moveDown(3);
  doc.y = 95;
}

function kv(doc, label, value, x = 50) {
  doc.font('Helvetica-Bold').fontSize(10).fillColor(MUTED).text(t(label), x, doc.y, { continued: true });
  doc.font('Helvetica').fillColor(INK).text(`  ${t(value)}`);
  doc.moveDown(0.3);
}

async function qrBlock(doc, code, x, y, size = 110) {
  const png = await qrPng(verificationUrl(code));
  doc.image(png, x, y, { width: size, height: size });
  doc.font('Helvetica').fontSize(7).fillColor(MUTED)
    .text(t(`Vérification : ${code}`), x - 20, y + size + 4, { width: size + 40, align: 'center' });
  doc.fillColor(INK);
}

/** Cachet et visa officiel du Recteur (UBMA Annaba) imprimé sur les attestations et lettres officielles */
function drawRectorStamp(doc, cx, cy) {
  const STAMP = '#0E3A7E';
  const SEAL_ACCENT = '#A1000C';
  doc.save();
  doc.lineWidth(2).strokeColor(STAMP).circle(cx, cy, 42).stroke();
  doc.lineWidth(0.8).strokeColor(SEAL_ACCENT).circle(cx, cy, 37).stroke();
  doc.lineWidth(0.6).strokeColor(STAMP).circle(cx, cy, 24).stroke();

  doc.fillColor(STAMP).font('Helvetica-Bold').fontSize(6.5)
    .text('UNIVERSITE BADJI MOKHTAR', cx - 35, cy - 31, { width: 70, align: 'center' });
  doc.fillColor(SEAL_ACCENT).font('Helvetica-Bold').fontSize(8)
    .text('LE RECTEUR', cx - 32, cy - 8, { width: 64, align: 'center' });
  doc.fillColor(STAMP).font('Helvetica').fontSize(5.8)
    .text('VISA OFFICIEL · R6', cx - 32, cy + 3, { width: 64, align: 'center' });
  doc.fillColor(STAMP).font('Helvetica-Bold').fontSize(6.5)
    .text('ANNABA · ALGERIE', cx - 35, cy + 25, { width: 70, align: 'center' });
  doc.restore();
}

// ---------------- Builders ----------------

export async function buildReceipt({ code, reg, event, payment, booking = null }) {
  return render({ size: 'A4', margin: 50, title: 'Reçu de paiement' }, async (doc) => {
    header(doc, 'Reçu de paiement électronique', 'Université Badji Mokhtar - Annaba · PUI R6 Manifestations scientifiques');
    doc.font('Helvetica-Bold').fontSize(13).text(t(event.title));
    doc.moveDown(0.8);
    kv(doc, 'N° de reçu :', code);
    kv(doc, 'Référence de transaction :', payment.transaction_ref);
    kv(doc, 'Passerelle :', `${payment.gateway} (simulée)`);
    kv(doc, 'Date du paiement :', formatDateTime(reg.paid_at));
    kv(doc, 'Participant :', reg.full_name);
    kv(doc, 'E-mail :', reg.email);
    kv(doc, 'Établissement :', reg.institution);
    kv(doc, 'Catégorie :', CATEGORY_LABELS[reg.category] || reg.category);
    kv(doc, 'Format :', reg.attendance_mode === 'online' ? 'En ligne' : 'Présentiel');
    if (booking && Number(booking.total_cost) > 0) {
      kv(doc, 'Hébergement :', `${booking.residence_name} (${booking.nights} nuit(s) · ${formatMoney(booking.total_cost)})`);
    }
    doc.moveDown(0.8);
    doc.rect(50, doc.y, 495, 44).fill('#eef6f9');
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(15).text(t(`Montant individuel : ${formatMoney(reg.amount)}`), 65, doc.y + 14);
    if (Number(payment?.amount || 0) > Number(reg.amount || 0)) {
      doc.moveDown(0.4);
      doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(t(`Transaction groupée (tiers inclus) : ${formatMoney(payment.amount)}`), 65);
    }
    doc.moveDown(2);
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(
      t("Aucune donnée de carte bancaire n'est conservée par la plateforme. Ce reçu est vérifiable en ligne via le QR Code."),
      50, doc.y, { width: 330 },
    );
    await qrBlock(doc, code, 420, 560);
  });
}

export async function buildBadge({ code, reg, event }) {
  return render({ size: 'A6', margin: 20, title: 'Badge' }, async (doc) => {
    const w = doc.page.width;
    doc.rect(0, 0, w, 64).fill(BRAND);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(10)
      .text(t(event.title), 14, 12, { width: w - 28, align: 'center', height: 36, ellipsis: true });
    doc.font('Helvetica').fontSize(7.5)
      .text(t(`${formatDate(event.start_date)} - ${formatDate(event.end_date)} · ${event.location || ''}`), 14, 48, { width: w - 28, align: 'center' });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(17).text(t(reg.full_name), 14, 82, { width: w - 28, align: 'center' });
    doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(t(reg.institution), 14, doc.y + 2, { width: w - 28, align: 'center' });
    const colors = { presenter: '#b4442a', listener: '#0b5e7a', student: '#2f7d32', speaker: '#6b3fa0', volunteer: '#d97706' };
    doc.rect(0, 150, w, 24).fill(colors[reg.category] || BRAND);
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(11)
      .text(t((CATEGORY_LABELS[reg.category] || reg.category).toUpperCase()), 0, 157, { width: w, align: 'center' });
    const png = await qrPng(verificationUrl(code));
    doc.image(png, (w - 150) / 2, 188, { width: 150, height: 150 });
    doc.fillColor(MUTED).font('Helvetica').fontSize(7).text(t(code), 0, 342, { width: w, align: 'center' });
    doc.fontSize(6.5).text(t("Badge personnel - à présenter à l'entrée"), 0, 356, { width: w, align: 'center' });
  });
}

export async function buildAttestation({ code, reg, event }) {
  return render({ size: 'A4', layout: 'landscape', margin: 50, title: 'Attestation de participation' }, async (doc) => {
    const w = doc.page.width;
    const h = doc.page.height;
    doc.lineWidth(3).rect(20, 20, w - 40, h - 40).stroke(BRAND);
    doc.lineWidth(0.8).rect(28, 28, w - 56, h - 56).stroke(BRAND);
    doc.fillColor(MUTED).font('Helvetica').fontSize(10)
      .text(t("République Algérienne Démocratique et Populaire · Ministère de l'Enseignement Supérieur et de la Recherche Scientifique"), 60, 50, { width: w - 120, align: 'center' });
    doc.text(t(`Université Badji Mokhtar - Annaba · ${event.entity_name || ''}`), { width: w - 120, align: 'center' });
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(30).text(t('ATTESTATION DE PARTICIPATION'), 60, 120, { width: w - 120, align: 'center' });
    doc.fillColor(INK).font('Helvetica').fontSize(14).moveDown(1.2);
    const role = { presenter: 'présentateur(trice)', listener: 'auditeur(trice)', student: 'participant(e) étudiant(e)', speaker: 'conférencier(ère) invité(e)', volunteer: 'bénévole' }[reg.category] || 'participant(e)';
    doc.text(t('Le comité d’organisation atteste que'), { width: w - 120, align: 'center' });
    doc.moveDown(0.6).font('Helvetica-Bold').fontSize(22).text(t(reg.full_name), { width: w - 120, align: 'center' });
    doc.font('Helvetica').fontSize(12).fillColor(MUTED).text(t(reg.institution), { width: w - 120, align: 'center' });
    doc.moveDown(0.8).fillColor(INK).fontSize(14).text(
      t(`a participé (${reg.attendance_mode === 'online' ? 'en ligne' : 'en présentiel'}) en qualité de ${role} à la manifestation scientifique « ${event.title} » (${eventTypeLabel(event)}), ` +
        `tenue du ${formatDate(event.start_date)} au ${formatDate(event.end_date)} - ${event.location || ''}.`),
      110, doc.y, { width: w - 220, align: 'center' },
    );
    doc.fontSize(11).text(t(`Fait à Annaba, le ${formatDate(nowSql())}`), w - 340, h - 175, { width: 260, align: 'center' });
    doc.font('Helvetica-Bold').text(t("Le Recteur de l'Université"), w / 2 - 125, h - 155, { width: 250, align: 'center' });
    drawRectorStamp(doc, w / 2, h - 102);
    doc.font('Helvetica-Bold').text(t("Le président du comité d'organisation"), w - 340, h - 155, { width: 260, align: 'center' });
    doc.font('Helvetica').fontSize(10).text(t(event.organizer_name || ''), w - 340, h - 135, { width: 260, align: 'center' });
    await qrBlock(doc, code, 80, h - 190, 100);
  });
}

/** D-03 / RG-11 — Attestations spécifiques : communication, évaluateur, comité d'org, bénévolat */
export async function buildRoleAttestation({ code, event, holderName, affiliation = '', kind, title = '', extra = '' }) {
  const headings = {
    comm_attestation: 'ATTESTATION DE COMMUNICATION',
    reviewer_attestation: "ATTESTATION D'ÉVALUATEUR",
    org_attestation: "ATTESTATION DE COMITÉ D'ORGANISATION",
    volunteer_attestation: 'ATTESTATION DE BÉNÉVOLAT',
    award_attestation: 'CERTIFICAT DE DISTINCTION SCIENTIFIQUE',
  };
  const bodyLines = {
    comm_attestation: `a présenté la communication intitulée « ${title} » (${extra}) lors de la manifestation « ${event.title} »`,
    reviewer_attestation: `a contribué en qualité de membre évaluateur du comité scientifique (${extra}) pour la manifestation « ${event.title} »`,
    org_attestation: `a participé activement à l'organisation (${extra}) de la manifestation scientifique « ${event.title} »`,
    volunteer_attestation: `a participé en qualité de bénévole étudiant à l'accueil et au bon déroulement de la manifestation « ${event.title} »`,
    award_attestation: `s'est distingué(e) en obtenant le prix « ${extra} » pour sa communication « ${title} » lors de « ${event.title} »`,
  };
  return render({ size: 'A4', layout: 'landscape', margin: 50, title: headings[kind] || 'Attestation' }, async (doc) => {
    const w = doc.page.width;
    const h = doc.page.height;
    doc.lineWidth(3).rect(20, 20, w - 40, h - 40).stroke(BRAND);
    doc.lineWidth(0.8).rect(28, 28, w - 56, h - 56).stroke(BRAND);
    doc.fillColor(MUTED).font('Helvetica').fontSize(10)
      .text(t("République Algérienne Démocratique et Populaire · Université Badji Mokhtar - Annaba"), 60, 50, { width: w - 120, align: 'center' });
    doc.text(t(event.entity_name || ''), { width: w - 120, align: 'center' });
    doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(26).text(t(headings[kind] || 'ATTESTATION'), 60, 115, { width: w - 120, align: 'center' });
    doc.fillColor(INK).font('Helvetica').fontSize(14).moveDown(1);
    doc.text(t("Le Rectorat et le comité d'organisation certifient que"), { width: w - 120, align: 'center' });
    doc.moveDown(0.5).font('Helvetica-Bold').fontSize(22).text(t(holderName), { width: w - 120, align: 'center' });
    if (affiliation) doc.font('Helvetica').fontSize(12).fillColor(MUTED).text(t(affiliation), { width: w - 120, align: 'center' });
    doc.moveDown(0.8).fillColor(INK).fontSize(13).text(
      t(`${bodyLines[kind]}, tenue du ${formatDate(event.start_date)} au ${formatDate(event.end_date)} - ${event.location || ''}.`),
      100, doc.y, { width: w - 200, align: 'center' },
    );
    doc.fontSize(11).text(t(`Fait à Annaba, le ${formatDate(nowSql())}`), w - 340, h - 175, { width: 260, align: 'center' });
    doc.font('Helvetica-Bold').text(t("Le Recteur de l'Université"), w / 2 - 125, h - 155, { width: 250, align: 'center' });
    drawRectorStamp(doc, w / 2, h - 102);
    doc.font('Helvetica-Bold').text(t("Le responsable de la manifestation"), w - 340, h - 155, { width: 260, align: 'center' });
    doc.font('Helvetica').fontSize(10).text(t(event.organizer_name || ''), w - 340, h - 135, { width: 260, align: 'center' });
    await qrBlock(doc, code, 80, h - 190, 100);
  });
}

/** PR-05 (Bonus) — Lettre officielle d'invitation pour visa (Conférencier invité) */
export async function buildInvitationLetter({ code, event, speaker }) {
  return render({ size: 'A4', margin: 55, title: "Lettre d'invitation officielle" }, async (doc) => {
    header(doc, "Lettre d'invitation officielle (Visa & Mission)", 'Université Badji Mokhtar - Annaba · Rectorat');
    doc.font('Helvetica').fontSize(10).fillColor(MUTED).text(t(`Annaba, le ${formatDate(nowSql())} · Réf. ${code}`), { align: 'right' });
    doc.moveDown(1).fillColor(INK).fontSize(11).text(t(`À l'attention de : ${speaker.full_name}`));
    doc.fillColor(MUTED).text(t(`Établissement d'origine : ${speaker.affiliation}`));
    doc.moveDown(1).fillColor(INK).font('Helvetica-Bold').fontSize(12)
      .text(t(`Objet : Invitation officielle en qualité de conférencier(ère) invité(e) — ${event.title}`));
    doc.moveDown(0.8).font('Helvetica').fontSize(11).text(
      t(`L'Université Badji Mokhtar - Annaba a l'honneur d'inviter ${speaker.full_name} (${speaker.affiliation}) ` +
        `à participer en qualité de conférencier(ère) invité(e) à la manifestation scientifique « ${event.title} » (${eventTypeLabel(event)}), ` +
        `qui se tiendra du ${formatDate(event.start_date)} au ${formatDate(event.end_date)} à ${event.location || 'Annaba, Algérie'}.`),
      { align: 'justify' },
    );
    doc.moveDown(0.6).text(t(`Intitulé de la conférence plénière : « ${speaker.talk_title} » (${speaker.delivery_mode === 'remote' ? 'intervention à distance' : 'intervention en présentiel'}).`));
    if (Number(speaker.travel_cost) > 0 || Number(speaker.accommodation_cost) > 0) {
      doc.moveDown(0.5).text(t(`Prise en charge accordée par l'établissement : Transport ${formatMoney(speaker.travel_cost)} · Hébergement ${formatMoney(speaker.accommodation_cost)}.`));
    }
    doc.moveDown(1).text(t("La présente attestation d'invitation est délivrée pour servir et valoir ce que de droit auprès des services consulaires et administratifs compétents."));
    doc.font('Helvetica-Bold').text(t("Le Recteur de l'Université"), 330, 560, { width: 200, align: 'center' });
    drawRectorStamp(doc, 430, 625);
    await qrBlock(doc, code, 60, 600, 95);
  });
}

export async function buildReviewReport({ code, submission, event, reviews, criteria }) {
  return render({ size: 'A4', margin: 50, title: "Rapport d'évaluation" }, async (doc) => {
    header(doc, "Rapport d'évaluation anonymisé", t(event.title));
    kv(doc, 'Soumission :', submission.number);
    kv(doc, 'Titre :', submission.title);
    kv(doc, 'Décision :', `${DECISION_LABELS[submission.decision]}${submission.accepted_format ? ` (${submission.accepted_format})` : ''}`);
    if (submission.decision_comment) kv(doc, 'Commentaire du comité :', submission.decision_comment);
    doc.moveDown(0.5);
    reviews.forEach((r, i) => {
      if (doc.y > 680) doc.addPage();
      doc.moveDown(0.6).font('Helvetica-Bold').fontSize(12).fillColor(BRAND).text(t(`Évaluation ${String.fromCharCode(65 + i)}`));
      doc.fillColor(INK).font('Helvetica').fontSize(10);
      for (const c of criteria) {
        const s = r.scores.find((x) => x.criterion_id === c.id);
        doc.text(t(`• ${c.label} (poids ${c.weight}) : ${s ? s.score : '-'} / 10`));
      }
      doc.font('Helvetica-Bold').text(t(`Note globale : ${r.overall_score} / 10`));
      doc.font('Helvetica').moveDown(0.3).text(t(r.comment_to_authors || ''), { align: 'justify' });
    });
    doc.moveDown(1).fontSize(8).fillColor(MUTED)
      .text(t("Évaluation en double aveugle : l'identité des évaluateurs n'est pas communiquée."));
    await qrBlock(doc, code, 440, 700, 80);
  });
}

/** D-01 — Programme officiel PDF */
export async function buildProgramPdf({ code, event, sessions, speakers = [] }) {
  return render({ size: 'A4', margin: 50, title: 'Programme officiel' }, async (doc) => {
    header(doc, 'Programme scientifique', t(`${event.title} · ${formatDate(event.start_date)} - ${formatDate(event.end_date)}`));
    kv(doc, 'Format :', FORMAT_LABELS[event.format] || 'Présentiel');
    kv(doc, 'Lieu :', event.location || '');
    if (speakers.length) {
      doc.moveDown(0.5).fillColor(BRAND).font('Helvetica-Bold').fontSize(12).text(t('Conférenciers invités'));
      doc.fillColor(INK).font('Helvetica').fontSize(10);
      for (const sp of speakers) {
        doc.text(t(`• ${sp.full_name} (${sp.affiliation}) — « ${sp.talk_title} » [${sp.delivery_mode === 'remote' ? 'À distance' : 'Sur place'}]`));
      }
    }
    for (const s of sessions) {
      if (doc.y > 680) doc.addPage();
      doc.moveDown(0.7).fillColor(BRAND).font('Helvetica-Bold').fontSize(12)
        .text(t(`${s.title} (${formatDate(s.day)} · ${s.start_time}–${s.end_time})`));
      doc.fillColor(MUTED).font('Helvetica').fontSize(9)
        .text(t(`${s.room || 'Salle à préciser'}${s.chair_name ? ` · Président : ${s.chair_name}` : ''}${s.visio_url ? ` · Visio : ${s.visio_url}` : ''}`));
      doc.fillColor(INK).fontSize(10).moveDown(0.2);
      for (const it of s.items) {
        if (doc.y > 720) doc.addPage();
        doc.text(t(`${it.start_time}–${it.end_time} | ${it.title} — ${it.presenter_name} (${it.delivery_mode === 'remote' ? 'À distance' : 'Sur place'})`));
      }
    }
    await qrBlock(doc, code, 440, 690, 80);
  });
}

/** D-02 — Livre des résumés PDF (exclut automatiquement les soumissions retirées RG-08) */
export async function buildAbstractsBook({ code, event, sessions, unscheduledPapers = [] }) {
  return render({ size: 'A4', margin: 50, title: 'Livre des résumés' }, async (doc) => {
    header(doc, 'Livre des résumés', t(`${event.title} · ${EVENT_TYPE_LABELS[event.type] || event.type}`));
    doc.font('Helvetica-Bold').fontSize(12).fillColor(BRAND).text(t('Sommaire par session'));
    doc.fillColor(INK).font('Helvetica').fontSize(10).moveDown(0.4);
    for (const s of sessions) {
      doc.font('Helvetica-Bold').text(t(`${s.title} (${formatDate(s.day)} · ${s.start_time}–${s.end_time})`));
      doc.font('Helvetica');
      for (const it of s.items) doc.text(t(`  - ${it.number} : ${it.title} (${it.presenter_name})`));
      doc.moveDown(0.3);
    }
    const allPapers = [...sessions.flatMap((s) => s.items.filter((i) => !i.is_speaker)), ...unscheduledPapers];
    for (const p of allPapers) {
      doc.addPage();
      doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(13).text(t(`${p.number} — ${p.title}`));
      doc.fillColor(MUTED).font('Helvetica').fontSize(10).text(t(p.authors || p.presenter_name || ''));
      doc.moveDown(0.6).fillColor(INK).fontSize(10.5).text(t(p.abstract || ''), { align: 'justify' });
      if (p.keywords) doc.moveDown(0.5).font('Helvetica-Bold').fontSize(9.5).text(t(`Mots-clés : ${p.keywords}`));
    }
    await qrBlock(doc, code, 440, 690, 80);
  });
}

/** D-04a — Liste des participants PDF */
export async function buildParticipantsListPdf({ code, event, registrations }) {
  return render({ size: 'A4', margin: 45, title: 'Liste des participants' }, async (doc) => {
    header(doc, 'Liste des participants', t(`${event.title} · ${registrations.length} inscrit(s)`));
    doc.font('Helvetica').fontSize(9);
    for (const [idx, r] of registrations.entries()) {
      if (doc.y > 740) doc.addPage();
      const line = `${idx + 1}. ${r.full_name} (${r.institution}) — ${CATEGORY_LABELS[r.category] || r.category} · ${r.attendance_mode === 'online' ? 'En ligne' : 'Présentiel'} · ${r.status === 'paid' ? 'Payé' : 'En attente'} · ${r.present ? 'Présent' : 'Absent'}`;
      doc.text(t(line));
      doc.moveDown(0.2);
    }
    await qrBlock(doc, code, 450, 700, 75);
  });
}

/** D-04b — Feuille d'émargement par session PDF */
export async function buildAttendanceSheetPdf({ code, event, sessions, registrations }) {
  return render({ size: 'A4', margin: 45, title: "Feuille d'émargement" }, async (doc) => {
    const list = sessions.length ? sessions : [{ title: 'Séance générale', day: event.start_date, start_time: '09:00', end_time: '17:00', room: event.location }];
    list.forEach((s, si) => {
      if (si > 0) doc.addPage();
      header(doc, "Feuille d'émargement", t(`${event.title} — ${s.title} (${formatDate(s.day)} · ${s.start_time}–${s.end_time})`));
      doc.font('Helvetica-Bold').fontSize(9).text(t('N°   Nom & Prénom                        Établissement                   Catégorie        Émargement'));
      doc.moveDown(0.3).font('Helvetica').fontSize(8.5);
      registrations.slice(0, 35).forEach((r, i) => {
        if (doc.y > 730) doc.addPage();
        doc.text(t(`${String(i + 1).padEnd(4)} ${String(r.full_name).slice(0, 28).padEnd(30)} ${String(r.institution).slice(0, 26).padEnd(28)} ${String(CATEGORY_LABELS[r.category] || r.category).slice(0, 14).padEnd(15)} ______________`));
        doc.moveDown(0.25);
      });
    });
    await qrBlock(doc, code, 450, 700, 75);
  });
}

/** PO-01 — Livre d'actes : couverture + sommaire (pdfkit) + articles fusionnés (pdf-lib) */
export async function buildProceedings({ code, event, papers }) {
  const loaded = [];
  for (const p of papers) {
    const buf = await readStored('uploads', p.stored_name);
    const pdf = await PdfLibDocument.load(buf);
    loaded.push({ ...p, pdf, pages: pdf.getPageCount() });
  }
  const tocPages = Math.max(1, Math.ceil(papers.length / 14));
  let page = 1 + tocPages + 1;
  for (const p of loaded) { p.startPage = page; page += p.pages; }

  const front = await render({ size: 'A4', margin: 60, title: "Livre d'actes" }, async (doc) => {
    doc.rect(0, 0, doc.page.width, doc.page.height).fill(BRAND);
    doc.fillColor('#ffffff').font('Helvetica').fontSize(12).text(t('Actes de la manifestation scientifique'), 60, 180, { align: 'center' });
    doc.font('Helvetica-Bold').fontSize(26).text(t(event.title), 60, 220, { align: 'center' });
    doc.font('Helvetica').fontSize(13).moveDown(1)
      .text(t(`${eventTypeLabel(event)} · ${formatDate(event.start_date)} - ${formatDate(event.end_date)}`), { align: 'center' })
      .text(t(event.location || ''), { align: 'center' });
    doc.fontSize(11).text(t(`Université Badji Mokhtar - Annaba · ${event.entity_name || ''}`), 60, 700, { align: 'center' });
    const png = await qrPng(verificationUrl(code));
    doc.image(png, doc.page.width / 2 - 40, 600, { width: 80 });

    for (let tp = 0; tp < tocPages; tp++) {
      doc.addPage();
      doc.fillColor(BRAND).font('Helvetica-Bold').fontSize(20).text(t(tp === 0 ? 'Sommaire' : 'Sommaire (suite)'), 60, 60);
      doc.moveDown(1);
      for (const p of loaded.slice(tp * 14, tp * 14 + 14)) {
        const y = doc.y;
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(10.5).text(t(p.title), 60, y, { width: 400 });
        doc.font('Helvetica').fontSize(9).fillColor(MUTED).text(t(`${p.authors} · ${p.number}${p.doi ? ` · DOI ${p.doi}` : ''}`), 60, doc.y, { width: 400 });
        doc.fillColor(INK).font('Helvetica-Bold').fontSize(10.5).text(String(p.startPage), 480, y, { width: 55, align: 'right' });
        doc.moveDown(0.8);
      }
    }
  });

  const out = await PdfLibDocument.create();
  out.setTitle(`Actes - ${event.title}`);
  out.setProducer('PUI R6');
  const frontDoc = await PdfLibDocument.load(front);
  for (const pg of await out.copyPages(frontDoc, frontDoc.getPageIndices())) out.addPage(pg);
  for (const p of loaded) {
    for (const pg of await out.copyPages(p.pdf, p.pdf.getPageIndices())) out.addPage(pg);
  }
  return Buffer.from(await out.save());
}

/** D-05 — Rapport final : bilans participatif, financier (prévisionnel vs réel) et scientifique */
export async function buildFinalReport({ code, event, stats }) {
  return render({ size: 'A4', margin: 50, title: 'Rapport final' }, async (doc) => {
    header(doc, 'Rapport final de la manifestation', t(event.title));
    kv(doc, 'Type :', eventTypeLabel(event));
    kv(doc, 'Dates :', `${formatDate(event.start_date)} - ${formatDate(event.end_date)}`);
    kv(doc, 'Lieu :', event.location || '');
    kv(doc, 'Organisateur :', event.organizer_name);
    kv(doc, 'Code budgétaire :', event.budget_code || '-');
    const section = (title) => { doc.moveDown(0.8).fillColor(BRAND).font('Helvetica-Bold').fontSize(13).text(t(title)); doc.fillColor(INK).moveDown(0.3); };
    section('1. Bilan participatif');
    kv(doc, 'Inscrits :', String(stats.registered));
    kv(doc, 'Inscriptions payées :', String(stats.paid));
    kv(doc, 'Présents (pointés) :', `${stats.present} (${stats.attendanceRate} %)`);
    for (const c of stats.byCategory) kv(doc, `  ${CATEGORY_LABELS[c.category] || c.category} :`, `${c.total} inscrits, ${c.present} présents`);
    kv(doc, 'Attestations délivrées :', String(stats.attestations));
    kv(doc, 'Hébergements réservés :', String(stats.accommodation));
    section('2. Bilan financier (prévisionnel vs réel)');
    kv(doc, 'Budget prévisionnel :', formatMoney(event.estimated_budget));
    kv(doc, 'Budget alloué (validateur) :', formatMoney(event.allocated_budget));
    kv(doc, 'Recettes des inscriptions :', formatMoney(stats.revenue));
    if (stats.partnerContributions) kv(doc, 'Contributions co-organisateurs / sponsors :', formatMoney(stats.partnerContributions));
    if (stats.speakerCosts) kv(doc, 'Prise en charge invités :', formatMoney(stats.speakerCosts));
    if (stats.actualExpenses) kv(doc, 'Dépenses réelles engagées :', formatMoney(stats.actualExpenses));
    if (stats.meals?.meals_needed != null) {
      kv(doc, 'Restauration / Pauses-café :', `${stats.meals.meals_needed} repas · ${stats.meals.coffee_breaks || stats.registered} pauses-café`);
    }
    for (const c of stats.revenueByCategory) kv(doc, `  ${CATEGORY_LABELS[c.category] || c.category} :`, formatMoney(c.amount));
    section('3. Bilan scientifique');
    kv(doc, 'Soumissions reçues :', String(stats.submissions));
    kv(doc, 'Acceptées :', String(stats.accepted));
    kv(doc, 'Révisions mineures :', String(stats.minorRevision));
    kv(doc, 'Retirées (RG-08) :', String(stats.withdrawn || 0));
    kv(doc, 'Refusées :', String(stats.rejected));
    kv(doc, "Taux d'acceptation :", `${stats.acceptanceRate} %`);
    kv(doc, 'Évaluations réalisées :', String(stats.reviews));
    kv(doc, 'Note moyenne :', stats.avgScore == null ? '-' : `${stats.avgScore} / 10`);
    for (const th of stats.byTheme) kv(doc, `  ${th.title} :`, `${th.total} soumissions, ${th.accepted} acceptées`);
    section('4. Valorisation');
    kv(doc, 'Archivage BIB :', event.bib_reference || 'non effectué');
    kv(doc, 'Indexation ASJP (DOI) :', event.asjp_doi || 'non effectuée');
    doc.moveDown(1).fontSize(8).fillColor(MUTED).text(t(`Rapport généré automatiquement le ${formatDateTime(nowSql())}.`));
    await qrBlock(doc, code, 440, 690, 80);
  });
}

// ---------------- Persistance ----------------

export async function ensureDocument({ type, targetType, targetId, eventId, holderName = null, code: fixedCode = null, regenerate = false }, build) {
  const existing = await one(
    'SELECT * FROM generated_documents WHERE type = ? AND target_type = ? AND target_id = ?',
    [type, targetType, targetId],
  );
  if (existing && !regenerate) return existing;
  const code = existing?.verification_code || fixedCode || randomCode(20);
  const buf = await build(code);
  const storedName = await storeGenerated(buf);
  if (existing) {
    await exec('UPDATE generated_documents SET stored_name = ?, created_at = ? WHERE id = ?', [storedName, nowSql(), existing.id]);
    return { ...existing, stored_name: storedName };
  }
  try {
    const res = await exec(
      `INSERT INTO generated_documents (type, target_type, target_id, event_id, verification_code, holder_name, stored_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [type, targetType, targetId, eventId, code, holderName, storedName, nowSql()],
    );
    return one('SELECT * FROM generated_documents WHERE id = ?', [res.insertId]);
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      return one('SELECT * FROM generated_documents WHERE type = ? AND target_type = ? AND target_id = ?', [type, targetType, targetId]);
    }
    throw err;
  }
}
