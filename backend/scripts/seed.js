import { Buffer } from 'node:buffer';
import { existsSync, readFileSync } from 'node:fs';
import process from 'node:process';

if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
}
import bcrypt from 'bcryptjs';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { randomCode, sha256 } from '../lib/tokens.js';
import { exec, nowSql, one, pool, query } from '../lib/db.js';
import { storeSubmissionPdf } from '../lib/storage.js';
import {
  archiveToBib,
  closeEvent,
  generateEditions,
  generateFinalReport,
  generateProceedings,
  sendToAsjp,
} from '../lib/postevent.js';
import { ensureDocument, buildBadge, buildReceipt } from '../lib/documents.js';
import { COMMITTEE_PROFILES } from './committee-cvs.js';

function dateIn(days) {
  const d = new Date(Date.now() + days * 86400_000);
  return d.toISOString().slice(0, 10);
}

function dtIn(days) {
  return `${dateIn(days)} 09:00:00`;
}

async function makePdf(title, author) {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  doc.setAuthor(author);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText(title.slice(0, 75), { x: 50, y: 760, size: 15, font });
  page.drawText('Document scientifique de demonstration — PUI R6 (UBMA Annaba)', { x: 50, y: 725, size: 10, font });
  return Buffer.from(await doc.save());
}

const TABLES_DELETE_ORDER = [
  'participant_requests',
  'request_batches',
  'event_collaborators',
  'collaborations',
  'event_surveys',
  'event_partners',
  'accommodation_bookings',
  'accommodation_offers',
  'generated_documents',
  'webhook_events',
  'payment_attempt_items',
  'payment_attempts',
  'registrations',
  'event_fees',
  'program_items',
  'invited_speakers',
  'program_sessions',
  'review_scores',
  'review_assignments',
  'review_criteria',
  'submission_files',
  'submission_authors',
  'submissions',
  'committee_members',
  'themes',
  'event_validations',
  'mock_r13_reservations',
  'mock_r13_rooms',
  'mock_bib_records',
  'mock_asjp_records',
  'notifications',
  'audit_log',
  'events',
  'university_calendar',
  'event_types',
  'users',
  'entities',
];

async function clearAllTables() {
  await exec('UPDATE events SET proceedings_doc_id = NULL, final_report_doc_id = NULL');
  await exec('UPDATE entities SET parent_id = NULL');
  for (const tbl of TABLES_DELETE_ORDER) {
    await exec(`DELETE FROM ${tbl}`);
  }
}

async function addEntity({ type, name, parentId = null, facultyId = null, departmentId = null }) {
  const res = await exec(
    'INSERT INTO entities (type, name, parent_id, faculty_id, department_id) VALUES (?, ?, ?, ?, ?)',
    [type, name, parentId, facultyId, departmentId],
  );
  const id = res.insertId;
  if (type === 'faculty') await exec('UPDATE entities SET faculty_id = ? WHERE id = ?', [id, id]);
  if (type === 'department') await exec('UPDATE entities SET department_id = ? WHERE id = ?', [id, id]);
  return id;
}

async function seedEventTypesAndCalendar() {
  const types = [
    ['conf_int', 'Conférence internationale', 'International Conference', 'مؤتمر دولي', 'international', 90, 1],
    ['conf_nat', 'Conférence nationale', 'National Conference', 'مؤتمر وطني', 'national', 60, 2],
    ['colloque_int', 'Colloque international', 'International Colloquium', 'ملتقى دولي', 'international', 90, 3],
    ['colloque_nat', 'Colloque national', 'National Colloquium', 'ملتقى وطني', 'national', 60, 4],
    ['ecole_thematique', 'École thématique', 'Thematic School', 'مدرسة موضوعاتية', 'national', 45, 5],
    ['journee_etude', "Journée d'étude", 'Study Day', 'يوم دراسي', 'local', 30, 6],
    ['seminaire', 'Séminaire', 'Seminar', 'ندوة', 'local', 15, 7],
    ['workshop', 'Workshop', 'Workshop', 'ورشة عمل', 'local', 15, 8],
    ['journee_doctorale', 'Journée doctorale', 'Doctoral Day', 'يوم دكتوراه', 'local', 21, 9],
    ['table_ronde', 'Table ronde', 'Round Table', 'مائدة مستديرة', 'local', 15, 10],
    ['autre', 'Autre / Événement personnalisé', 'Other / Custom event', 'أخرى / تظاهرة مخصصة', 'local', 15, 11],
  ];
  for (const row of types) {
    await exec(
      'INSERT INTO event_types (code, label_fr, label_en, label_ar, scope, min_lead_days, is_active, position) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
      row,
    );
  }

  const cal = [
    ["Session d'examens S1 (RG-03)", 'exam', dateIn(18), dateIn(28)],
    ['Vacances universitaires de printemps (RG-03)', 'vacation', dateIn(50), dateIn(58)],
    ['Fête nationale — Jour férié (RG-03)', 'holiday', dateIn(120), dateIn(120)],
  ];
  for (const row of cal) {
    await exec('INSERT INTO university_calendar (title, kind, start_date, end_date) VALUES (?, ?, ?, ?)', row);
  }
}

async function seedEntitiesAndUsers(pwHash) {
  const univ = await addEntity({ type: 'university', name: 'Université Badji Mokhtar - Annaba (UBMA)' });

  const facNames = [
    ['ft', 'Faculté de Technologie'],
    ['fs', 'Faculté des Sciences'],
    ['fsi', "Faculté des Sciences de l'Ingéniorat"],
    ['fm', 'Faculté de Médecine'],
    ['fd', 'Faculté de Droit et Sciences Politiques'],
    ['fse', 'Faculté des Sciences Économiques et Gestion'],
    ['fl', 'Faculté des Lettres et Langues'],
    ['fst', 'Faculté des Sciences de la Terre'],
  ];
  const e = { univ };
  for (const [key, name] of facNames) {
    e[key] = await addEntity({ type: 'faculty', name, parentId: univ });
  }

  e.dep_info = await addEntity({ type: 'department', name: "Département d'Informatique", parentId: e.ft, facultyId: e.ft });
  e.dep_elec = await addEntity({ type: 'department', name: "Département d'Électronique", parentId: e.ft, facultyId: e.ft });
  e.dep_math = await addEntity({ type: 'department', name: 'Département de Mathématiques', parentId: e.fs, facultyId: e.fs });
  e.dep_gm = await addEntity({ type: 'department', name: 'Département de Génie Mécanique', parentId: e.fsi, facultyId: e.fsi });
  e.lab = await addEntity({
    type: 'lab',
    name: 'Laboratoire de Recherche en Informatique (LRI)',
    parentId: e.dep_info,
    facultyId: e.ft,
    departmentId: e.dep_info,
  });

  const userRows = [
    ['rectorat', 'rectorat@univ-annaba.dz', 'Pr. Mohamed Saadi', 'N3', 'Université Badji Mokhtar - Annaba', univ],
    ['doyen_ft', 'doyen.ft@univ-annaba.dz', 'Pr. Nadia Khelifi', 'N2', 'Université Badji Mokhtar - Annaba', e.ft],
    ['doyen_fs', 'doyen.fs@univ-annaba.dz', 'Pr. Farid Boubekeur', 'N2', 'Université Badji Mokhtar - Annaba', e.fs],
    ['doyen_fsi', 'doyen.fsi@univ-annaba.dz', 'Pr. Salim Merzougui', 'N2', 'Université Badji Mokhtar - Annaba', e.fsi],
    ['chef_info', 'chef.dept.info@univ-annaba.dz', 'Dr. Kamel Bouzid', 'N1', 'Université Badji Mokhtar - Annaba', e.dep_info],
    ['chef_elec', 'chef.dept.elec@univ-annaba.dz', 'Dr. Mourad Ziani', 'N1', 'Université Badji Mokhtar - Annaba', e.dep_elec],
    ['dir_lri', 'directeur.lri@univ-annaba.dz', 'Pr. Rachid Mansouri', 'N4', 'Université Badji Mokhtar - Annaba', e.lab],
    ['org', 'organisateur@univ-annaba.dz', 'Dr. Amina Benali', 'A2', 'Université Badji Mokhtar - Annaba', e.dep_info],
    ['ats', 'ats@univ-annaba.dz', 'Mme Samia Rahmani', 'A3', 'Université Badji Mokhtar - Annaba', univ],
    ['etud', 'etudiant@univ-annaba.dz', 'Yacine Djebbar', 'A1', 'Université Badji Mokhtar - Annaba', e.dep_info],
    ['vol2', 'benali.etu@univ-annaba.dz', 'Lina Benali', 'A1', 'Université Badji Mokhtar - Annaba', e.dep_info],
    ['vol3', 'khelifi.etu@univ-annaba.dz', 'Amine Khelifi', 'A1', 'Université Badji Mokhtar - Annaba', e.dep_math],
    ['brahimi', 'y.brahimi@univ-annaba.dz', 'Dr. Youcef Brahimi', 'A2', 'Université Badji Mokhtar - Annaba', e.dep_elec, 'Intelligence Artificielle, Machine Learning, Vision par ordinateur'],
    ['aitali', 's.aitali@univ-annaba.dz', 'Dr. Sofiane Ait Ali', 'A2', 'Université Badji Mokhtar - Annaba', e.dep_math, 'Cybersécurité, Détection d’intrusions, Cloud Security'],
    ['mansouri_n', 'n.mansouri@univ-annaba.dz', 'Dr. Nadia Mansouri', 'A2', 'Université Badji Mokhtar - Annaba', e.dep_info, 'Systèmes d’information, Données'],
    ['belkacem', 'h.belkacem@univ-annaba.dz', 'Pr. Hakim Belkacem', 'A2', 'Université Badji Mokhtar - Annaba', e.fsi, 'Systèmes embarqués, IA appliquée'],
    ['guendouz', 'r.guendouz@univ-annaba.dz', 'Dr. Rym Guendouz', 'A2', 'Université Badji Mokhtar - Annaba', e.lab, 'Gestion financière & Projets scientifiques'],
    ['lyon', 'evaluateur@univ-lyon1.fr', 'Pr. Claire Martin', 'EXT', 'Université Claude Bernard Lyon 1', null, 'Intelligence Artificielle, Deep Learning, NLP, Éthique IA'],
    ['paris', 'ext.paris@sorbonne.fr', 'Pr. Jean-Luc Moreau', 'EXT', 'Sorbonne Université', null, 'Cybersécurité, Cryptographie, Sécurité Réseaux'],
    ['auteur1', 'auteur@usthb.dz', 'Dr. Karim Haddad', 'EXT', 'USTHB - Alger', null],
    ['auteur2', 'auteur2@esi.dz', 'Dr. Meriem Zekri', 'EXT', 'ESI - Alger', null],
    ['auteur3', 'auteur3@univ-constantine2.dz', 'Dr. Tarek Benseghir', 'EXT', 'Université Constantine 2', null],
  ];

  const profileMap = {
    org: COMMITTEE_PROFILES.organisateur,
    dir_lri: COMMITTEE_PROFILES.directeur,
    lyon: COMMITTEE_PROFILES.evaluateur,
    brahimi: COMMITTEE_PROFILES.bouhadada,
    aitali: COMMITTEE_PROFILES.farah,
    belkacem: COMMITTEE_PROFILES.azizi,
    paris: COMMITTEE_PROFILES.benyahia,
  };

  const u = {};
  for (const [key, email, fullName, role, institution, entityId, specialty = null] of userRows) {
    const prof = profileMap[key] || {};
    const academicTitle = prof.academic_title || (fullName.startsWith('Pr.') ? 'Professeur des Universités (Pr.)' : fullName.startsWith('Dr.') ? 'Maître de Conférences (MCA/MCB)' : null);
    const labUnit = prof.lab_unit || (specialty ? `Équipe ${specialty.split(',')[0].trim()}` : null);
    const cvJson = prof.cv ? JSON.stringify(prof.cv) : null;
    const res = await exec(
      'INSERT INTO users (email, password_hash, full_name, role, institution, specialty, academic_title, lab_unit, cv_json, entity_id, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
      [email, pwHash, fullName, role, institution, specialty, academicTitle, labUnit, cvJson, entityId],
    );
    u[key] = { id: res.insertId, email, full_name: fullName, role, institution, specialty, entity_id: entityId };
  }
  return { e, u };
}

async function seedRooms() {
  const rooms = [
    ['AMPHI-A', 'Amphithéâtre Central A', 'Campus Central', 350],
    ['SALLE-CONF-1', 'Salle de conférences 1', 'Faculté de Technologie', 150],
    ['SALLE-CONF-2', 'Salle de conférences 2', 'Faculté des Sciences', 120],
    ['SALLE-SEMIN-INFO', 'Salle Séminaire Informatique', "Département d'Informatique", 60],
    ['SALLE-SEMIN-FSI', 'Salle Séminaire FSI', 'FSI', 80],
    ['LAB-VISIO-LRI', 'Salle Visio LRI', 'Laboratoire LRI', 45],
  ];
  for (const r of rooms) {
    await exec('INSERT INTO mock_r13_rooms (code, name, building, capacity) VALUES (?, ?, ?, ?)', r);
  }
}

async function createSubmission({ eventId, number, submitter, themeId, title, abstract, keywords, language, preferredFormat, status, decision = null, acceptedFormat = null, comment = null, deciderId = null, similarity = 11.4, hasFinal = 0 }) {
  const pdfBuf = await makePdf(`${number} - ${title}`, submitter.full_name);
  const { storedName, anonName } = await storeSubmissionPdf(pdfBuf);
  const res = await exec(
    `INSERT INTO submissions
       (event_id, number, submitter_id, theme_id, title, abstract, keywords, language, preferred_format,
        status, decision, accepted_format, decision_comment, decided_by, decided_at, similarity_score, current_version, has_final)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      eventId, number, submitter.id, themeId, title, abstract, keywords, language, preferredFormat,
      status, decision, acceptedFormat, comment, deciderId, decision ? nowSql() : null, similarity, hasFinal ? 2 : 1, hasFinal,
    ],
  );
  const subId = res.insertId;
  await exec(
    'INSERT INTO submission_authors (submission_id, position, full_name, email, affiliation, is_corresponding) VALUES (?, 1, ?, ?, ?, 1)',
    [subId, submitter.full_name, submitter.email, submitter.institution],
  );
  await exec(
    `INSERT INTO submission_files (submission_id, version, kind, stored_name, anon_name, original_name, size_bytes, sha256, page_count, uploaded_at)
     VALUES (?, 1, 'initial', ?, ?, 'article.pdf', ?, ?, 2, ?)`,
    [subId, storedName, anonName, pdfBuf.length, sha256(pdfBuf), nowSql()],
  );
  if (hasFinal) {
    const finalBuf = await makePdf(`${number} FINAL - ${title}`, submitter.full_name);
    const fin = await storeSubmissionPdf(finalBuf);
    await exec(
      `INSERT INTO submission_files (submission_id, version, kind, stored_name, anon_name, original_name, size_bytes, sha256, page_count, uploaded_at)
       VALUES (?, 2, 'final', ?, ?, 'article-final.pdf', ?, ?, 2, ?)`,
      [subId, fin.storedName, fin.anonName, finalBuf.length, sha256(finalBuf), nowSql()],
    );
  }
  return subId;
}

async function addReviewScore({ subId, reviewerId, criteriaIds, scores, rec, commentAuth, commentConf }) {
  const weights = [0.4, 0.35, 0.25];
  const overall = Number(scores.reduce((acc, s, i) => acc + s * weights[i], 0).toFixed(2));
  const res = await exec(
    `INSERT INTO review_assignments
       (submission_id, reviewer_id, status, assigned_at, due_at, overall_score, recommendation, comment_to_authors, comment_confidential, completed_at)
     VALUES (?, ?, 'completed', ?, ?, ?, ?, ?, ?, ?)`,
    [subId, reviewerId, nowSql(), dtIn(14), overall, rec, commentAuth, commentConf, nowSql()],
  );
  for (let i = 0; i < criteriaIds.length; i += 1) {
    await exec('INSERT INTO review_scores (assignment_id, criterion_id, score) VALUES (?, ?, ?)', [res.insertId, criteriaIds[i], scores[i]]);
  }
}

async function createRegistrationRow({ event, userId = null, category, attendanceMode = 'presential', fullName, email, institution, amount, status = 'paid', present = 0, gateway = 'CIB', withDocs = false }) {
  const badgeCode = randomCode(20);
  const token = randomCode(32);
  const txRef = status === 'paid' ? `TX-${randomCode(10)}` : null;
  const paidAt = status === 'paid' ? nowSql() : null;
  const checkedAt = present ? nowSql() : null;

  const res = await exec(
    `INSERT INTO registrations
       (event_id, user_id, category, attendance_mode, full_name, email, phone, institution, consent_given, consent_at,
        amount, status, access_token_hash, badge_code, transaction_ref, paid_at, present, checked_in_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      event.id, userId, category, attendanceMode, fullName, email, '0550123456', institution, nowSql(),
      amount, status, sha256(token), badgeCode, txRef, paidAt, present, checkedAt,
    ],
  );
  const reg = await one('SELECT * FROM registrations WHERE id = ?', [res.insertId]);

  if (status === 'paid') {
    const pRes = await exec(
      'INSERT INTO payment_attempts (registration_id, transaction_ref, gateway, amount, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [reg.id, txRef, gateway, amount, 'succeeded', nowSql(), nowSql()],
    );
    if (withDocs) {
      const payment = await one('SELECT * FROM payment_attempts WHERE id = ?', [pRes.insertId]);
      await ensureDocument(
        { type: 'receipt', targetType: 'registration', targetId: reg.id, eventId: event.id, holderName: reg.full_name },
        (code) => buildReceipt({ code, reg, event, payment }),
      );
      await ensureDocument(
        { type: 'badge', targetType: 'registration', targetId: reg.id, eventId: event.id, holderName: reg.full_name, code: badgeCode },
        (code) => buildBadge({ code, reg, event }),
      );
    }
  }
  return reg;
}

async function seedCnia2027({ e, u }) {
  const cniaRes = await exec(
    `INSERT INTO events
       (slug, type, scope, format, title, title_en, cover_image, description, description_en, objectives, organizer_id, entity_id,
        start_date, end_date, location, room_code, room_reservation_ref, max_capacity, estimated_budget, allocated_budget, budget_code,
        status, cfp_open_date, cfp_deadline, review_deadline, author_reg_deadline, submission_format, reviewers_per_submission,
        submitted_at, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'cnia-2027', 'conf_nat', 'national', 'hybrid',
      "Conférence Nationale sur l'Intelligence Artificielle (CNIA 2027)",
      'National Conference on Artificial Intelligence (CNIA 2027)',
      '/assets/events/ai-conf.jpg',
      "Édition annuelle réunissant chercheurs et industriels algériens autour de l'IA appliquée, du TALN arabe/français et de la gouvernance des données.",
      'Annual national conference on applied AI, Arabic/French NLP, and data governance.',
      'Promouvoir la recherche nationale en IA et structurer les coopérations université-entreprise.',
      u.org.id, e.dep_info,
      dateIn(75), dateIn(77),
      'Amphithéâtre Central A — UBMA Annaba & Visio', 'AMPHI-A', 'R13-CNIA-2027', 300,
      500000, 450000, '2027-R6-0101', 'validated',
      dtIn(-20), dtIn(30), dtIn(50), dateIn(65),
      'PDF format IEEE/LNCS, 6 à 8 pages, résumé max 300 mots.', 2,
      dtIn(-28), dtIn(-22),
    ],
  );
  const cniaId = cniaRes.insertId;
  await exec(
    'INSERT INTO mock_r13_reservations (reference, room_code, start_date, end_date, holder, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['R13-CNIA-2027', 'AMPHI-A', dateIn(75), dateIn(77), 'CNIA 2027', nowSql()],
  );

  for (const [lvl, dec, op, by] of [
    ['N1', 'approved', 'Avis favorable du département Informatique.', u.chef_info.id],
    ['N2', 'approved', 'Avis favorable de la Faculté de Technologie.', u.doyen_ft.id],
    ['N3', 'approved', 'Validation finale Rectorat et dotation budgétaire accordée.', u.rectorat.id],
  ]) {
    await exec(
      'INSERT INTO event_validations (event_id, level, decision, opinion, allocated_budget, budget_code, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [cniaId, lvl, dec, op, lvl === 'N3' ? 450000 : null, lvl === 'N3' ? '2027-R6-0101' : null, by, nowSql()],
    );
  }

  const themeIds = [];
  for (const [i, fr, en] of [
    [1, 'Apprentissage profond & Vision', 'Deep Learning & Vision'],
    [2, 'Traitement automatique du langage (TALN)', 'Natural Language Processing'],
    [3, 'IA responsable & Sécurité', 'Trustworthy AI & Security'],
    [4, 'Systèmes embarqués & IoT', 'Embedded Systems & IoT'],
  ]) {
    const tr = await exec('INSERT INTO themes (event_id, title, title_en, position) VALUES (?, ?, ?, ?)', [cniaId, fr, en, i]);
    themeIds.push(tr.insertId);
  }

  const critIds = [];
  for (const [i, label, weight] of [[1, 'Originalité scientifique', 0.4], [2, 'Rigueur méthodologique', 0.35], [3, 'Clarté et rédaction', 0.25]]) {
    const cr = await exec('INSERT INTO review_criteria (event_id, label, weight, position) VALUES (?, ?, ?, ?)', [cniaId, label, weight, i]);
    critIds.push(cr.insertId);
  }

  for (const [cat, amt, onl] of [['presenter', 5000, 2500], ['listener', 2500, 1000], ['student', 1000, 500]]) {
    await exec('INSERT INTO event_fees (event_id, category, amount, amount_online) VALUES (?, ?, ?, ?)', [cniaId, cat, amt, onl]);
  }
  await exec('INSERT INTO accommodation_offers (event_id, residence_name, total_places, price_per_night) VALUES (?, ?, ?, ?)', [cniaId, 'Résidence universitaire El-Bouni', 40, 1500]);
  await exec('INSERT INTO accommodation_offers (event_id, residence_name, total_places, price_per_night) VALUES (?, ?, ?, ?)', [cniaId, 'Résidence Sidi Amar', 25, 1200]);

  for (const [user, committee, role, isExt] of [
    [u.org, 'scientific', 'chair', 0],
    [u.brahimi, 'scientific', 'reviewer', 0],
    [u.aitali, 'scientific', 'reviewer', 0],
    [u.lyon, 'scientific', 'reviewer', 1],
    [u.paris, 'scientific', 'reviewer', 1],
    [u.belkacem, 'scientific', 'reviewer', 0],
    [u.mansouri_n, 'organization', 'org_chair', 0],
    [u.guendouz, 'organization', 'treasurer', 0],
    [u.ats, 'organization', 'logistics', 0],
    [u.etud, 'organization', 'volunteer', 0],
    [u.vol2, 'organization', 'volunteer', 0],
    [u.vol3, 'organization', 'volunteer', 0],
  ]) {
    await exec(
      'INSERT INTO committee_members (event_id, user_id, committee, role, affiliation, specialty, is_external, invited_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [cniaId, user.id, committee, role, user.institution, user.specialty || null, isExt, nowSql(), nowSql()],
    );
  }
  await exec(
    'INSERT INTO event_partners (event_id, name, kind, logo_url, website, contribution_amount) VALUES (?, ?, ?, ?, ?, ?)',
    [cniaId, 'CERIST Alger', 'co_organizer', '/assets/events/tech-summit.jpg', 'https://www.cerist.dz', 120000],
  );
  await exec(
    'INSERT INTO event_partners (event_id, name, kind, logo_url, website, contribution_amount) VALUES (?, ?, ?, ?, ?, ?)',
    [cniaId, 'Algérie Télécom — Innovation', 'sponsor', '/assets/events/ai-conf.jpg', 'https://www.algerietelecom.dz', 150000],
  );

  const sp1 = await exec(
    'INSERT INTO invited_speakers (event_id, full_name, email, affiliation, talk_title, delivery_mode, travel_cost, accommodation_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [cniaId, u.lyon.full_name, u.lyon.email, u.lyon.institution, "Fondements éthiques de l'IA en milieu académique", 'remote', 0, 0],
  );
  const sp2 = await exec(
    'INSERT INTO invited_speakers (event_id, full_name, email, affiliation, talk_title, delivery_mode, travel_cost, accommodation_cost) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [cniaId, u.belkacem.full_name, u.belkacem.email, u.belkacem.institution, 'Souveraineté des données et LLM francophones et arabes', 'presential', 25000, 15000],
  );

  // 12 soumissions dont 3 acceptees (1 sans auteur inscrit RG-08) et 1 evaluation divergente
  const subSpecs = [
    ['CNIA-001', u.auteur1, 0, 'fr', 'oral', 'accepted', 'accepted', 'oral', 'Excellente contribution empirique.', 8.2, 1],
    ['CNIA-002', u.auteur2, 1, 'en', 'oral', 'accepted', 'accepted', 'oral', 'Accepté — inscription auteur attendue avant J-7 (RG-08).', 12.1, 0],
    ['CNIA-003', u.auteur3, 2, 'fr', 'poster', 'accepted', 'accepted', 'poster', 'Accepté en session poster.', 14.5, 1],
    ['CNIA-004', u.auteur1, 1, 'fr', 'oral', 'reviewed', null, null, null, 18.0, 0],
    ['CNIA-005', u.auteur2, 0, 'en', 'oral', 'minor_revision', 'minor_revision', null, 'Préciser les hyperparamètres.', 10.2, 0],
    ['CNIA-006', u.auteur3, 3, 'fr', 'poster', 'minor_revision', 'minor_revision', null, 'Compléter la section expérimentale.', 15.8, 0],
    ['CNIA-007', u.auteur1, 2, 'ar', 'oral', 'rejected', 'rejected', null, 'Hors périmètre expérimental requis.', 27.4, 0],
    ['CNIA-008', u.auteur2, 3, 'fr', 'poster', 'rejected', 'rejected', null, 'Corpus insuffisant.', 22.1, 0],
    ['CNIA-009', u.auteur3, 0, 'en', 'oral', 'under_review', null, null, null, 9.5, 0],
    ['CNIA-010', u.brahimi, 1, 'fr', 'oral', 'under_review', null, null, null, 7.8, 0],
    ['CNIA-011', u.mansouri_n, 2, 'fr', 'poster', 'submitted', null, null, null, 6.4, 0],
    ['CNIA-012', u.auteur3, 3, 'ar', 'oral', 'submitted', null, null, null, 11.0, 0],
  ];

  const subIds = [];
  for (const [num, subUser, thIdx, lang, pref, st, dec, accFmt, comm, sim, hasFin] of subSpecs) {
    const sid = await createSubmission({
      eventId: cniaId, number: num, submitter: subUser, themeId: themeIds[thIdx],
      title: `Travaux ${num} — Modèles adaptatifs pour les systèmes intelligents (${lang.toUpperCase()})`,
      abstract: 'Cette étude propose une architecture hybride combinant apprentissage auto-supervisé et contraintes métiers pour améliorer la robustesse des modèles sur des jeux de données scientifiques universitaires tout en réduisant le coût de calcul.',
      keywords: 'intelligence artificielle, apprentissage profond, évaluation, UBMA',
      language: lang, preferredFormat: pref, status: st, decision: dec, acceptedFormat: accFmt,
      comment: comm, deciderId: dec ? u.org.id : null, similarity: sim, hasFinal: hasFin,
    });
    subIds.push(sid);
  }

  // Évaluations complètes pour CNIA-001 (accord) et CNIA-004 (divergence forte : 9.0 vs 3.5)
  await addReviewScore({
    subId: subIds[0], reviewerId: u.brahimi.id, criteriaIds: critIds,
    scores: [8.5, 8.0, 8.0], rec: 'accept',
    commentAuth: 'Très bonne rigueur expérimentale et résultats reproductibles.',
    commentConf: 'Acceptation recommandée sans réserve.',
  });
  await addReviewScore({
    subId: subIds[0], reviewerId: u.lyon.id, criteriaIds: critIds,
    scores: [8.0, 8.5, 8.0], rec: 'accept',
    commentAuth: 'Méthodologie solide, état de l’art actualisé.',
    commentConf: 'Bon article pour session plénière.',
  });
  await addReviewScore({
    subId: subIds[3], reviewerId: u.aitali.id, criteriaIds: critIds,
    scores: [9.0, 9.0, 9.0], rec: 'accept',
    commentAuth: 'Approche très innovante sur le corpus arabe.',
    commentConf: 'Très favorable (9/10).',
  });
  await addReviewScore({
    subId: subIds[3], reviewerId: u.paris.id, criteriaIds: critIds,
    scores: [3.5, 3.5, 3.5], rec: 'reject',
    commentAuth: 'Protocole statistique trop léger sur les sous-ensembles.',
    commentConf: 'Avis divergent (3.5/10) — nécessite arbitrage du président.',
  });

  // Programme détaillé (2 sessions dont 1 hybride avec visio + 2 conférenciers + 1 comm)
  const s1 = await exec(
    'INSERT INTO program_sessions (event_id, title, session_type, day, start_time, end_time, room, visio_url, chair_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [cniaId, "Session d'ouverture & Conférences plénières", 'keynote', dateIn(75), '09:00', '12:00', 'AMPHI-A', 'https://visio.univ-annaba.dz/cnia-2027-pleniere', u.org.full_name],
  );
  await exec(
    'INSERT INTO program_items (session_id, speaker_id, presenter_name, delivery_mode, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)',
    [s1.insertId, sp1.insertId, u.lyon.full_name, 'remote', '09:15', '10:00'],
  );
  await exec(
    'INSERT INTO program_items (session_id, speaker_id, presenter_name, delivery_mode, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)',
    [s1.insertId, sp2.insertId, u.belkacem.full_name, 'presential', '10:15', '11:00'],
  );
  await exec(
    'INSERT INTO program_items (session_id, submission_id, presenter_name, delivery_mode, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)',
    [s1.insertId, subIds[0], u.auteur1.full_name, 'presential', '11:00', '11:30'],
  );

  const cniaEv = await one('SELECT e.*, en.name AS entity_name, u.full_name AS organizer_name FROM events e JOIN entities en ON en.id = e.entity_id JOIN users u ON u.id = e.organizer_id WHERE e.id = ?', [cniaId]);

  // 30 inscriptions (note: auteur2@esi.dz N'EST PAS inscrit => cas RG-08)
  await createRegistrationRow({ event: cniaEv, userId: u.auteur1.id, category: 'presenter', attendanceMode: 'presential', fullName: u.auteur1.full_name, email: u.auteur1.email, institution: u.auteur1.institution, amount: 5000, status: 'paid', present: 0, withDocs: true });
  await createRegistrationRow({ event: cniaEv, userId: u.auteur3.id, category: 'presenter', attendanceMode: 'online', fullName: u.auteur3.full_name, email: u.auteur3.email, institution: u.auteur3.institution, amount: 2500, status: 'paid', present: 0, withDocs: true });
  await createRegistrationRow({ event: cniaEv, userId: u.etud.id, category: 'student', attendanceMode: 'presential', fullName: u.etud.full_name, email: u.etud.email, institution: u.etud.institution, amount: 1000, status: 'paid', present: 0, withDocs: true });
  for (let i = 4; i <= 30; i += 1) {
    const mode = i % 3 === 0 ? 'online' : 'presential';
    const cat = i % 4 === 0 ? 'student' : i % 5 === 0 ? 'presenter' : 'listener';
    const amt = cat === 'student' ? (mode === 'online' ? 500 : 1000) : cat === 'presenter' ? (mode === 'online' ? 2500 : 5000) : (mode === 'online' ? 1000 : 2500);
    const st = i > 26 ? 'pending_payment' : 'paid';
    await createRegistrationRow({
      event: cniaEv,
      category: cat,
      attendanceMode: mode,
      fullName: `Participant Démo ${i}`,
      email: `participant.${i}@univ-demo.dz`,
      institution: i % 2 === 0 ? 'Université de Guelma' : 'Université Badji Mokhtar - Annaba',
      amount: amt,
      status: st,
      gateway: i % 2 === 0 ? 'DAHABIA' : 'SATIM',
      withDocs: i <= 6 && st === 'paid',
    });
  }

  // Collaborateurs délégués sur CNIA 2027
  await exec(
    `INSERT INTO event_collaborators (event_id, user_id, collab_role, can_edit_event, can_triage_req, can_ai_assist, can_logistics, invited_by)
     VALUES (?, ?, 'co_organizer', 1, 1, 1, 1, ?),
            (?, ?, 'request_coordinator', 0, 1, 1, 1, ?)`,
    [cniaId, u.mansouri_n.id, u.org.id, cniaId, u.guendouz.id, u.org.id],
  );

  // Lot pré-approuvé N2 + file haute volumétrie de demandes participants (CNIA 2027)
  const batchRes = await exec(
    `INSERT INTO request_batches (event_id, batch_code, title, created_by, ai_summary, organizer_note, total_requests, total_amount, status, n2_decided_by, n2_decision, n2_opinion, n2_decided_at)
     VALUES (?, 'LOT-CNIA2027-001', ?, ?, ?, ?, 4, 14000, 'n2_approved', ?, 'approved', ?, ?)`,
    [
      cniaId,
      'Lot prioritaire n° 1 — Exonérations doctorants & présentateurs hors wilaya',
      u.org.id,
      'Synthèse IA : 4 demandes à fort impact scientifique (doctorants et jeunes chercheurs). Budget cumulé 14 000 DZD. Risque de doublon : 0%.',
      'Dossier vérifié par la coordination ; transmission groupée pour signature Doyen (N2) puis Direction/Rectorat (N3).',
      u.doyen_ft.id,
      'Avis favorable de la Faculté (N2) pour prise en charge groupée sur le reliquat manifestations scientifiques.',
      nowSql(),
    ],
  );
  const batchId1 = batchRes.insertId;
  const regsAll1 = await query('SELECT id, full_name, email, institution, category FROM registrations WHERE event_id = ? ORDER BY id', [cniaId]);
  const sampleRequests = [
    ['fee_waiver', "Exonération frais d'inscription doctorant", 'Doctorant en 3e année sans financement de laboratoire ; communication soumise en apprentissage fédéré.', 1500, 1, 'n2_approved', batchId1, 88, 'escalate_batch'],
    ['fee_waiver', 'Prise en charge partielle frais présentateur', 'Chercheur associé externe intervenant en session NLP ; demande de prise en charge.', 6000, 1, 'n2_approved', batchId1, 84, 'escalate_batch'],
    ['accommodation_grant', 'Hébergement résidence universitaire (2 nuits)', 'Arrivée depuis Alger pour présentation orale ; demande de chambre en résidence universitaire.', 2500, 1, 'n2_approved', batchId1, 81, 'escalate_batch'],
    ['travel_grant', 'Prise en charge mission / transport ferroviaire', 'Déplacement inter-universitaire Guelma-Annaba pour démonstration workshop.', 4000, 1, 'n2_approved', batchId1, 79, 'escalate_batch'],
    ['fee_waiver', 'Demande exonération frais étudiant master 2', 'Étudiante en Master 2 IA ; souhaite assister aux plénières sans frais.', 1500, 1, 'pending', null, 50, null],
    ['fee_waiver', "Exonération frais d'inscription chercheur", "Laboratoire sans dotation annuelle ; demande d'exonération complète.", 6000, 1, 'pending', null, 50, null],
    ['accommodation_grant', 'Hébergement urgence résidence Sidi Achour', "Besoin d'hébergement 2 nuits à tarif universitaire.", 800, 1, 'pending', null, 50, null],
    ['accommodation_grant', 'Hébergement hors quota — intervenant Skikda', "Sollicite une place d'hébergement universitaire pour 3 nuits.", 1200, 1, 'pending', null, 50, null],
    ['travel_grant', 'Bourse mobilité jeune chercheur', 'Trajet longue distance avec présentation de poster ; demande aide transport.', 5500, 1, 'pending', null, 50, null],
    ['quota_extension', 'Extension quota atelier pratique IA embarquée', "Groupe de 4 doctorants souhaitant intégrer l'atelier en dépassement.", 0, 1, 'pending', null, 50, null],
    ['certificate_rectification', 'Correction orthographique du nom sur badge', 'Prénom composé mal orthographié lors de la saisie initiale.', 0, 0, 'pending', null, 50, null],
    ['certificate_rectification', 'Ajout affiliation secondaire sur attestation', "Mentionner le laboratoire d'accueil en plus de l'université d'origine.", 0, 0, 'pending', null, 50, null],
    ['fee_waiver', 'Exonération auditeur libre club scientifique', "Membre actif du club informatique UBMA participant à l'organisation.", 3500, 1, 'pending', null, 50, null],
    ['accommodation_grant', 'Demande hébergement binôme doctorants', 'Deux nuits en résidence universitaire pour assister aux deux jours.', 1600, 1, 'pending', null, 50, null],
    ['travel_grant', 'Frais de déplacement équipe démonstration', 'Transport matériel robotique depuis Constantine.', 7000, 1, 'pending', null, 50, null],
    ['quota_extension', 'Dérogation inscription tardive groupe recherche', "Demande d'ouverture de 3 places supplémentaires auditeurs.", 0, 1, 'pending', null, 50, null],
    ['fee_waiver', 'Bourse inscription jeune enseignante vacataire', 'Enseignante vacataire sans prise en charge institutionnelle.', 3500, 1, 'pending', null, 50, null],
    ['certificate_rectification', 'Duplicata reçu électronique format administratif', "Besoin d'un libellé complet de l'établissement sur le reçu.", 0, 0, 'pending', null, 50, null],
  ];
  for (const [idx, item] of sampleRequests.entries()) {
    const [reqType, subject, details, amount, reqN2N3, status, bId, score, aiRec] = item;
    const reg = regsAll1[idx % Math.max(1, regsAll1.length)];
    await exec(
      `INSERT INTO participant_requests
        (event_id, registration_id, requester_name, requester_email, institution, participant_category,
         request_type, subject, details, requested_amount, requires_dean_director, priority_score,
         ai_recommendation, ai_confidence, ai_rationale, ai_analyzed_at, status, batch_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cniaId, reg?.id ?? null, reg?.full_name ?? `Participant Démo ${idx + 1}`, reg?.email ?? `demande${idx + 1}@exemple.dz`,
        reg?.institution ?? 'Université Badji Mokhtar - Annaba', ['presenter', 'listener', 'student'].includes(reg?.category) ? reg.category : 'listener',
        reqType, subject, details, amount, reqN2N3, score,
        aiRec, aiRec ? 91 : null, aiRec ? 'Pré-qualifié dans le lot prioritaire n°1.' : null,
        aiRec ? nowSql() : null, status, bId,
      ],
    );
  }
}

async function seedJecs2026({ e, u }) {
  const jecsRes = await exec(
    `INSERT INTO events
       (slug, type, scope, format, title, title_en, cover_image, description, objectives, organizer_id, entity_id,
        start_date, end_date, location, room_code, max_capacity, estimated_budget, allocated_budget, budget_code,
        status, cfp_open_date, cfp_deadline, review_deadline, reviewers_per_submission, submitted_at, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'jecs-2026', 'journee_etude', 'local', 'presential',
      "Journée d'Étude sur la Cybersécurité et les Systèmes (JECS 2026)",
      'Study Day on Cybersecurity and Systems (JECS 2026)',
      '/assets/events/cyber-sec.jpg',
      'Journée scientifique clôturée servant de référence pour les actes, attestations QR, archivage BIB et indexation ASJP.',
      'Diffusion des travaux de sécurité réseau du département.',
      u.org.id, e.dep_info,
      dateIn(-40), dateIn(-39),
      'Salle de conférences 1 — Faculté de Technologie', 'SALLE-CONF-1', 120,
      90000, 85000, '2026-R6-0088', 'validated',
      dtIn(-90), dtIn(-55), dtIn(-45), 2, dtIn(-95), dtIn(-90),
    ],
  );
  const jecsId = jecsRes.insertId;
  await exec('INSERT INTO themes (event_id, title, title_en, position) VALUES (?, ?, ?, 1)', [jecsId, 'Sécurité réseau & Cryptographie', 'Network Security']);
  const th = await one('SELECT id FROM themes WHERE event_id = ?', [jecsId]);
  await exec('INSERT INTO event_fees (event_id, category, amount, amount_online) VALUES (?, ?, ?, ?)', [jecsId, 'presenter', 2000, 1000]);
  await exec('INSERT INTO event_fees (event_id, category, amount, amount_online) VALUES (?, ?, ?, ?)', [jecsId, 'listener', 1000, 500]);
  await exec('INSERT INTO event_fees (event_id, category, amount, amount_online) VALUES (?, ?, ?, ?)', [jecsId, 'student', 0, 0]);

  await exec(
    'INSERT INTO committee_members (event_id, user_id, committee, role, affiliation, is_external, invited_at, accepted_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    [jecsId, u.org.id, 'scientific', 'chair', u.org.institution, nowSql(), nowSql()],
  );
  await exec(
    'INSERT INTO committee_members (event_id, user_id, committee, role, affiliation, is_external, invited_at, accepted_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    [jecsId, u.brahimi.id, 'scientific', 'reviewer', u.brahimi.institution, nowSql(), nowSql()],
  );
  await exec(
    'INSERT INTO committee_members (event_id, user_id, committee, role, affiliation, is_external, invited_at, accepted_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    [jecsId, u.etud.id, 'organization', 'volunteer', u.etud.institution, nowSql(), nowSql()],
  );

  const sub1 = await createSubmission({
    eventId: jecsId, number: 'JECS-001', submitter: u.auteur1, themeId: th.id,
    title: 'Détection d’intrusions Zero-Day sur réseaux campus',
    abstract: 'Analyse comparative des méthodes de détection comportementale sur le trafic universitaire.',
    keywords: 'cybersécurité, IDS, campus', language: 'fr', preferredFormat: 'oral',
    status: 'accepted', decision: 'accepted', acceptedFormat: 'oral', comment: 'Accepté et présenté.',
    deciderId: u.org.id, similarity: 8.5, hasFinal: 1,
  });
  const sRow = await exec(
    'INSERT INTO program_sessions (event_id, title, session_type, day, start_time, end_time, room, chair_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [jecsId, 'Session Cybersécurité', 'oral', dateIn(-40), '09:00', '12:00', 'SALLE-CONF-1', u.org.full_name],
  );
  await exec(
    'INSERT INTO program_items (session_id, submission_id, presenter_name, delivery_mode, start_time, end_time) VALUES (?, ?, ?, ?, ?, ?)',
    [sRow.insertId, sub1, u.auteur1.full_name, 'presential', '09:30', '10:00'],
  );

  const jecsEv = await one('SELECT e.*, en.name AS entity_name, u.full_name AS organizer_name FROM events e JOIN entities en ON en.id = e.entity_id JOIN users u ON u.id = e.organizer_id WHERE e.id = ?', [jecsId]);
  await createRegistrationRow({ event: jecsEv, userId: u.auteur1.id, category: 'presenter', fullName: u.auteur1.full_name, email: u.auteur1.email, institution: u.auteur1.institution, amount: 2000, status: 'paid', present: 1, withDocs: true });
  await createRegistrationRow({ event: jecsEv, userId: u.etud.id, category: 'student', fullName: u.etud.full_name, email: u.etud.email, institution: u.etud.institution, amount: 0, status: 'paid', present: 1, withDocs: true });

  await closeEvent(jecsEv, u.org, { demo: true });
  for (const kind of ['program_pdf', 'abstracts_book', 'participants_list', 'attendance_sheet']) {
    await generateEditions(jecsEv, kind, u.org);
  }
  await generateProceedings(jecsEv, u.org);
  const refreshed = await one('SELECT e.*, en.name AS entity_name, u.full_name AS organizer_name FROM events e JOIN entities en ON en.id = e.entity_id JOIN users u ON u.id = e.organizer_id WHERE e.id = ?', [jecsId]);
  await archiveToBib(refreshed, u.org);
  await sendToAsjp(refreshed, u.org);
  await generateFinalReport(refreshed, u.org);
}

async function seedValidationAndMultiFacultyEvents({ e, u }) {
  // 4 événements de validation & règles métiers (CDC §7)
  const extra = [
    // 1) Local en attente N1 (chef_info -> doyen_ft)
    {
      slug: 'jiia-2027', type: 'journee_etude', scope: 'local', format: 'presential', cover: '/assets/events/engineering-workshop.jpg',
      title: "Journée d'Initiation à l'Ingénierie Automatique (JIIA 2027)",
      org: u.org, ent: e.dep_info, start: dateIn(40), end: dateIn(40), room: 'SALLE-SEMIN-INFO',
      cap: 60, est: 45000, alloc: null, status: 'submitted', withSub: false,
    },
    // 2) International approuvé par N4 + N2, en attente N3 (rectorat)
    {
      slug: 'icai-2027', type: 'conf_int', scope: 'international', format: 'hybrid', cover: '/assets/events/ai-conf.jpg',
      title: 'International Conference on Applied Informatics (ICAI 2027)',
      org: u.dir_lri, ent: e.lab, start: dateIn(105), end: dateIn(107), room: 'AMPHI-A',
      cap: 300, est: 900000, alloc: null, status: 'n2_approved', withSub: false,
    },
    // 3) Chevauchement dans la même faculté (ft) que CNIA 2027 (dateIn(75)) -> RG-15
    {
      slug: 'wds-ft-2027', type: 'workshop', scope: 'local', format: 'presential', cover: '/assets/events/engineering-workshop.jpg',
      title: 'Workshop Systèmes Embarqués FT (chevauchement RG-15 avec CNIA)',
      org: u.brahimi, ent: e.dep_elec, start: dateIn(75), end: dateIn(76), room: 'SALLE-CONF-1',
      cap: 80, est: 60000, alloc: null, status: 'n1_approved', withSub: false,
    },
    // 4) Brouillon international < 90 jours (délai RG-14 insuffisant à la soumission)
    {
      slug: 'colloque-retard-2027', type: 'colloque_int', scope: 'international', format: 'online', cover: '/assets/events/science-research.jpg',
      title: 'Colloque International Express (test RG-14 < 90 jours)',
      org: u.org, ent: e.dep_info, start: dateIn(45), end: dateIn(46), room: null,
      cap: 200, est: 120000, alloc: null, status: 'draft', withSub: false,
    },
    // 5) Faculté des Sciences (pour comparaison 8 facultés TB-03 N3)
    {
      slug: 'mathematiques-appl-2026', type: 'colloque_nat', scope: 'national', format: 'presential', cover: '/assets/events/science-research.jpg',
      title: 'Colloque National de Mathématiques Appliquées (CNMA)',
      org: u.aitali, ent: e.dep_math, start: dateIn(-20), end: dateIn(-19), room: 'SALLE-CONF-2',
      cap: 120, est: 160000, alloc: 140000, status: 'closed', withSub: true,
    },
    // 6) Faculté des Sciences de l'Ingéniorat (pour comparaison 8 facultés TB-03 N3)
    {
      slug: 'genie-meca-2027', type: 'seminaire', scope: 'local', format: 'presential', cover: '/assets/events/engineering-workshop.jpg',
      title: 'Séminaire Innovation Mécanique & Matériaux',
      org: u.belkacem, ent: e.dep_gm, start: dateIn(35), end: dateIn(35), room: 'SALLE-SEMIN-FSI',
      cap: 80, est: 75000, alloc: 70000, status: 'validated', withSub: false,
    },
    // 7) Grande compétition étudiante & collaboration inter-universitaire (autre / custom type)
    {
      slug: 'hackathon-olympiades-ia-2027', type: 'autre', customType: 'Compétition nationale étudiante & Hackathon',
      scope: 'national', format: 'hybrid', cover: '/assets/events/tech-summit.jpg',
      title: 'Grand Hackathon Inter-Universitaire & Olympiades IA UBMA 2027',
      org: u.org, ent: e.dep_info, start: dateIn(82), end: dateIn(84), room: 'AMPHI-A',
      cap: 400, est: 350000, alloc: 300000, status: 'validated', withSub: false,
      isCompetition: 1,
      prizes: '1er Prix : 150 000 DZD + Incubation · 2e Prix : 90 000 DZD · 3e Prix : 50 000 DZD',
      rules: 'Équipes de 2 à 4 étudiants issus des universités partenaires ; prototype livré en 48 h.',
      partners: 'Université Constantine 2, USTHB Alger, ESI Alger',
    },
  ];

  let hackathonId = null;
  for (const item of extra) {
    const res = await exec(
      `INSERT INTO events
         (slug, type, custom_type, scope, format, is_competition, competition_prizes, competition_rules, partner_universities,
          title, cover_image, description, organizer_id, entity_id,
          start_date, end_date, location, room_code, max_capacity, estimated_budget, allocated_budget, status, cfp_open_date, cfp_deadline)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        item.slug, item.type, item.customType || null, item.scope, item.format,
        item.isCompetition ? 1 : 0, item.prizes || null, item.rules || null, item.partners || null,
        item.title, item.cover,
        item.isCompetition
          ? 'Grande compétition nationale étudiante co-organisée avec plusieurs universités algériennes autour de l’IA, des logiciels libres et de la cybersécurité.'
          : `Manifestation de démonstration (${item.slug}).`,
        item.org.id, item.ent,
        item.start, item.end, 'UBMA Annaba', item.room, item.cap, item.est, item.alloc, item.status,
        dtIn(-15), dtIn(20),
      ],
    );
    const evId = res.insertId;
    if (item.slug === 'hackathon-olympiades-ia-2027') hackathonId = evId;
    const th = await exec('INSERT INTO themes (event_id, title, position) VALUES (?, ?, 1)', [evId, 'Thème principal']);
    await exec('INSERT INTO review_criteria (event_id, label, weight, position) VALUES (?, ?, 1.0, 1)', [evId, 'Qualité globale']);
    await exec('INSERT INTO event_fees (event_id, category, amount, amount_online) VALUES (?, ?, 1500, 800)', [evId, 'listener']);
    await exec('INSERT INTO event_fees (event_id, category, amount, amount_online) VALUES (?, ?, 3000, 1500)', [evId, 'presenter']);
    await exec('INSERT INTO event_fees (event_id, category, amount, amount_online) VALUES (?, ?, 0, 0)', [evId, 'student']);

    if (item.slug === 'icai-2027') {
      await exec(
        'INSERT INTO event_validations (event_id, level, decision, opinion, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?)',
        [evId, 'N4', 'approved', 'Avis favorable du laboratoire LRI.', u.dir_lri.id, nowSql()],
      );
      await exec(
        'INSERT INTO event_validations (event_id, level, decision, opinion, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?)',
        [evId, 'N2', 'approved', 'Avis favorable de la Faculté de Technologie — transmis au Rectorat.', u.doyen_ft.id, nowSql()],
      );
    }
    if (item.slug === 'wds-ft-2027') {
      await exec(
        'INSERT INTO event_validations (event_id, level, decision, opinion, decided_by, decided_at) VALUES (?, ?, ?, ?, ?, ?)',
        [evId, 'N1', 'approved', 'Avis favorable du département Électronique.', u.chef_elec.id, nowSql()],
      );
    }
    if (item.withSub) {
      await createSubmission({
        eventId: evId, number: 'CNMA-001', submitter: u.auteur2, themeId: th.insertId,
        title: 'Méthodes numériques multi-échelles', abstract: 'Simulation numérique et validation expérimentale.',
        keywords: 'analyse numérique, EDP', language: 'fr', preferredFormat: 'oral',
        status: 'accepted', decision: 'accepted', acceptedFormat: 'oral', comment: 'Accepté.',
        deciderId: u.aitali.id, similarity: 9.0,
      });
      const evRow = await one('SELECT * FROM events WHERE id = ?', [evId]);
      await createRegistrationRow({ event: evRow, category: 'presenter', fullName: u.auteur2.full_name, email: u.auteur2.email, institution: u.auteur2.institution, amount: 3000, status: 'paid', present: 1 });
    }
  }

  // Collaborations inter-universitaires & propositions de compétitions étudiantes
  await exec(
    `INSERT INTO collaborations
       (kind, title, organization_name, organization_type, city_country, contact_name, contact_email, contact_phone,
        description, objectives, proposed_dates, expected_participants, prizes_or_contribution, linked_event_id, status, review_note, reviewed_by, reviewed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'approved', ?, ?, ?)`,
    [
      'student_competition',
      'Co-organisation Olympiades Inter-Universitaires d’IA & Robotique',
      'Université Constantine 2 — Abdelhamid Mehri',
      'university',
      'Constantine, Algérie',
      'Pr. Tarek Benseghir',
      'auteur3@univ-constantine2.dz',
      '0550112233',
      'Partenariat académique et logistique pour accueillir les équipes finalistes de l’Est algérien à l’UBMA Annaba.',
      'Stimuler l’innovation étudiante inter-universitaire et co-financer les prix.',
      `${dateIn(82)} → ${dateIn(84)}`,
      400,
      'Co-financement jury + 100 000 DZD de dotation matériel',
      hackathonId,
      'Convention validée par le Rectorat et intégrée au Grand Hackathon UBMA 2027.',
      u.rectorat.id,
      nowSql(),
    ],
  );
  await exec(
    `INSERT INTO collaborations
       (kind, title, organization_name, organization_type, city_country, contact_name, contact_email, contact_phone,
        description, objectives, proposed_dates, expected_participants, prizes_or_contribution, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'submitted')`,
    [
      'university_collab',
      'Challenge National Cybersécurité CTF — Édition Est',
      'ESI — École Nationale Supérieure d’Informatique',
      'university',
      'Alger, Algérie',
      'Dr. Meriem Zekri',
      'auteur2@esi.dz',
      '0550998877',
      'Proposition de co-organisation d’une grande compétition étudiante CTF en sécurité des systèmes entre l’ESI et l’UBMA.',
      'Former les clubs étudiants aux défenses réseau et sélectionner l’équipe nationale.',
      'Juin 2027 (2 jours)',
      250,
      'Plateforme d’épreuves + mentors cybersécurité + trophées',
    ],
  );
}

async function main() {
  const reset = process.argv.includes('--reset');
  const existing = await one('SELECT COUNT(*) AS n FROM users');
  if (existing.n > 0 && !reset) {
    console.log('Base déjà peuplée (relancez avec --reset pour réinitialiser).');
    await pool().end();
    return;
  }

  console.log('Réinitialisation et peuplement CDC §7/§9 en cours…');
  await clearAllTables();
  const pwHash = await bcrypt.hash('Demo@2026!', 12);

  await seedEventTypesAndCalendar();
  const { e, u } = await seedEntitiesAndUsers(pwHash);
  await seedRooms();
  await seedCnia2027({ e, u });
  await seedJecs2026({ e, u });
  await seedValidationAndMultiFacultyEvents({ e, u });

  console.log('✔ Seed terminé (8 facultés, 10 types, calendrier RG-03, CNIA 2027, JECS 2026, 4 dossiers de validation).');
  await pool().end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
