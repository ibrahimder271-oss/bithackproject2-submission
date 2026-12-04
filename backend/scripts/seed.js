/**
 * Jeu de données de démonstration (CDC §6) :
 *  - 1 conférence en cours d'appel (CNIA 2027) : 4 thèmes, comité de 6 membres dont 2 externes,
 *    12 soumissions de 3 institutions, 30 inscrits répartis sur les 3 catégories ;
 *  - 1 journée d'étude terminée (JECS 2026) pour démontrer clôture, attestations, actes, BIB, ASJP, rapport final ;
 *  - salles R13 simulées (dont une salle déjà réservée), offres d'hébergement à quota ;
 *  - comptes de démo pour chaque profil (mot de passe commun : Demo@2026!).
 *
 * Utilise le compte applicatif restreint (DML uniquement).
 *   npm run db:seed            (base vide)
 *   npm run db:seed -- --reset (vide toutes les tables puis réinsère)
 */
import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });
dotenv.config({ quiet: true });

const { default: bcrypt } = await import('bcryptjs');
const { default: PDFDocument } = await import('pdfkit');
const { createHash, randomBytes } = await import('node:crypto');
const db = await import('../lib/db.js');
const { storeSubmissionPdf } = await import('../lib/storage.js');

const { exec, one, query, pool, nowSql, toSqlDateTime } = db;
const DEMO_PASSWORD = 'Demo@2026!';
const DAY = 24 * 3600 * 1000;

const sha256 = (v) => createHash('sha256').update(v).digest('hex');
const code = (n = 20) => {
  const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = randomBytes(n);
  return Array.from(b, (x) => a[x % a.length]).join('');
};
const dateOnly = (offsetDays) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
const dt = (offsetDays, hour = 23, minute = 59) => {
  const d = new Date(Date.now() + offsetDays * DAY);
  d.setUTCHours(hour, minute, 0, 0);
  return toSqlDateTime(d);
};

const TABLES_IN_DELETE_ORDER = [
  'mock_asjp_records', 'mock_bib_records', 'mock_r13_reservations', 'mock_r13_rooms',
  'accommodation_bookings', 'accommodation_offers', 'notifications', 'audit_log', 'generated_documents',
  'webhook_events', 'payment_attempts', 'registrations', 'event_fees', 'program_items', 'program_sessions',
  'review_scores', 'review_assignments', 'review_criteria', 'submission_files', 'submission_authors',
  'submissions', 'committee_members', 'themes', 'event_validations', 'events', 'users', 'entities',
];

function paperPdf({ title, abstract, authors, keywords }) {
  return new Promise((resolve) => {
    const doc = new PDFDocument({
      size: 'A4', margin: 60,
      // Métadonnées volontairement nominatives : la copie servie aux évaluateurs les efface (double aveugle)
      info: { Title: title, Author: authors.map((a) => a.full_name).join(', '), Keywords: keywords, Creator: 'Seed R6' },
    });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.font('Helvetica-Bold').fontSize(16).text(title, { align: 'center' });
    doc.moveDown().font('Helvetica-Oblique').fontSize(10).text('[Version anonymisée pour évaluation en double aveugle]', { align: 'center' });
    doc.moveDown().font('Helvetica-Bold').fontSize(11).text('Résumé');
    doc.font('Helvetica').fontSize(10).text(abstract, { align: 'justify' });
    doc.moveDown().font('Helvetica-Bold').text('Mots-clés : ', { continued: true }).font('Helvetica').text(keywords);
    for (const h of ['1. Introduction', '2. Travaux connexes', '3. Méthodologie', '4. Résultats expérimentaux', '5. Conclusion']) {
      doc.moveDown().font('Helvetica-Bold').fontSize(11).text(h);
      doc.font('Helvetica').fontSize(10).text(
        'Ce document de démonstration simule le texte intégral de la communication. ' +
        'Il décrit le contexte, les contributions, le protocole expérimental et les résultats obtenus, ' +
        'ainsi que les perspectives de recherche ouvertes par ce travail.', { align: 'justify' },
      );
    }
    doc.addPage().font('Helvetica-Bold').fontSize(11).text('Références');
    doc.font('Helvetica').fontSize(9).text('[1] A. Auteur, « Référence de démonstration », Revue algérienne d’informatique, 2025.');
    doc.end();
  });
}

async function insertUser(u, hash) {
  const r = await exec(
    `INSERT INTO users (email, password_hash, full_name, role, institution, entity_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [u.email, hash, u.full_name, u.role, u.institution, u.entity_id ?? null, nowSql()],
  );
  return r.insertId;
}

async function log(eventId, actorId, action, targetType, targetId, at, details = null) {
  await exec(
    `INSERT INTO audit_log (event_id, actor_id, action, target_type, target_id, details, ip, created_at) VALUES (?, ?, ?, ?, ?, ?, '127.0.0.1', ?)`,
    [eventId, actorId, action, targetType, targetId, details, at + '.000'],
  );
}

async function main() {
  const reset = process.argv.includes('--reset');
  const existing = await one('SELECT COUNT(*) AS n FROM users');
  if (Number(existing.n) > 0) {
    if (!reset) {
      console.log('La base contient déjà des données. Relancez avec « npm run db:seed -- --reset » pour tout réinitialiser.');
      return;
    }
    await exec('UPDATE entities SET parent_id = NULL'); // auto-référence
    for (const t of TABLES_IN_DELETE_ORDER) await exec(`DELETE FROM ${t}`);
    console.log('✔ Tables vidées.');
  }

  // ---------- Entités ----------
  const E = {};
  E.ubma = (await exec(`INSERT INTO entities (type, name) VALUES ('university', 'Université Badji Mokhtar - Annaba')`)).insertId;
  E.ft = (await exec(`INSERT INTO entities (type, name, parent_id) VALUES ('faculty', 'Faculté de Technologie', ?)`, [E.ubma])).insertId;
  await exec('UPDATE entities SET faculty_id = id WHERE id = ?', [E.ft]);
  E.fs = (await exec(`INSERT INTO entities (type, name, parent_id) VALUES ('faculty', 'Faculté des Sciences', ?)`, [E.ubma])).insertId;
  await exec('UPDATE entities SET faculty_id = id WHERE id = ?', [E.fs]);
  E.info = (await exec(`INSERT INTO entities (type, name, parent_id, faculty_id) VALUES ('department', 'Département d''Informatique', ?, ?)`, [E.ft, E.ft])).insertId;
  await exec('UPDATE entities SET department_id = id WHERE id = ?', [E.info]);
  E.lri = (await exec(`INSERT INTO entities (type, name, parent_id, faculty_id, department_id) VALUES ('lab', 'Laboratoire de Recherche en Informatique (LRI)', ?, ?, ?)`, [E.info, E.ft, E.info])).insertId;

  // ---------- Utilisateurs ----------
  const hash = await bcrypt.hash(DEMO_PASSWORD, 12);
  const UBMA = 'Université Badji Mokhtar - Annaba';
  const LYON = 'Université Claude Bernard Lyon 1';
  const TUNIS = 'Université de Tunis El Manar';
  const UMC = 'Université Frères Mentouri - Constantine 1';
  const USTHB = 'USTHB - Alger';
  const U = {};
  const users = [
    ['organisateur', 'organisateur@univ-annaba.dz', 'Dr. Amina Benali', 'A2', UBMA, E.info],
    ['directeur', 'directeur.lri@univ-annaba.dz', 'Pr. Rachid Mansouri', 'N4', UBMA, E.lri],
    ['doyen', 'doyen.ft@univ-annaba.dz', 'Pr. Nadia Khelifi', 'N2', UBMA, E.ft],
    ['rectorat', 'rectorat@univ-annaba.dz', 'Pr. Mohamed Saadi', 'N3', UBMA, E.ubma],
    ['chefdept', 'chef.dept.info@univ-annaba.dz', 'Dr. Kamel Bouzid', 'N1', UBMA, E.info],
    ['ats', 'ats@univ-annaba.dz', 'Mme Samia Rahmani', 'A3', UBMA, E.ubma],
    ['etudiant', 'etudiant@univ-annaba.dz', 'Yacine Djebbar', 'A1', UBMA, E.info],
    ['evaluateur', 'evaluateur@univ-lyon1.fr', 'Pr. Claire Martin', 'EXT', LYON, null],
    ['trabelsi', 'hichem.trabelsi@utm.tn', 'Pr. Hichem Trabelsi', 'EXT', TUNIS, null],
    ['brahimi', 'y.brahimi@univ-annaba.dz', 'Dr. Youcef Brahimi', 'A2', UBMA, E.info],
    ['hamdi', 'l.hamdi@univ-annaba.dz', 'Dr. Leila Hamdi', 'A2', UBMA, E.info],
    ['aitali', 's.aitali@univ-annaba.dz', 'Dr. Sofiane Ait Ali', 'A2', UBMA, E.lri],
    ['auteur', 'auteur@usthb.dz', 'Dr. Karim Haddad', 'EXT', USTHB, null],
    ['belkacem', 'm.belkacem@univ-annaba.dz', 'Dr. Meriem Belkacem', 'A2', UBMA, E.info],
    ['ziani', 'r.ziani@univ-annaba.dz', 'Dr. Riad Ziani', 'A2', UBMA, E.lri],
    ['boudjemaa', 'f.boudjemaa@umc.edu.dz', 'Dr. Farida Boudjemaa', 'EXT', UMC, null],
    ['mebarki', 'a.mebarki@umc.edu.dz', 'Dr. Adel Mebarki', 'EXT', UMC, null],
    ['ouali', 'n.ouali@usthb.dz', 'Dr. Nassima Ouali', 'EXT', USTHB, null],
  ];
  for (const [key, email, name, role, inst, ent] of users) {
    U[key] = await insertUser({ email, full_name: name, role, institution: inst, entity_id: ent }, hash);
  }
  const INST = { belkacem: UBMA, ziani: UBMA, boudjemaa: UMC, mebarki: UMC, ouali: USTHB };
  const NAMES = Object.fromEntries(users.map(([k, e, n]) => [k, { email: e, name: n }]));
  console.log(`✔ ${users.length} comptes créés (mot de passe : ${DEMO_PASSWORD}).`);

  // ---------- R13 (salles simulées) ----------
  for (const [c, n, b, cap] of [
    ['AMPHI-A', 'Amphithéâtre A', 'Bloc Technologie (Sidi Amar)', 400],
    ['AUDITORIUM', 'Auditorium central', 'Rectorat', 800],
    ['SALLE-CONF-1', 'Salle de conférences 1', 'Faculté de Technologie', 120],
    ['SALLE-LRI', 'Salle de séminaires du LRI', 'Laboratoire LRI', 40],
  ]) await exec('INSERT INTO mock_r13_rooms (code, name, building, capacity) VALUES (?, ?, ?, ?)', [c, n, b, cap]);
  await exec(
    'INSERT INTO mock_r13_reservations (reference, room_code, start_date, end_date, holder, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['R13-EXTERNE01', 'AUDITORIUM', dateOnly(25), dateOnly(40), 'Colloque national de médecine (Faculté de Médecine)', nowSql()],
  );

  // ================= Événement 1 : CNIA 2027 (appel en cours) =================
  const cniaStart = dateOnly(60);
  const cniaEnd = dateOnly(61);
  const ev1 = (await exec(
    `INSERT INTO events (slug, type, title, title_en, description, description_en, objectives, organizer_id, entity_id,
                         start_date, end_date, location, room_code, room_reservation_ref, estimated_budget, allocated_budget, budget_code,
                         resources_allocated, status, cfp_open_date, cfp_deadline, review_deadline, submission_format,
                         reviewers_per_submission, submitted_at, published_at, created_at)
     VALUES (?, 'conf_nat', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'AMPHI-A', 'R13-CNIA2027', 1800000, 1500000, '2027-R6-0142',
             ?, 'validated', ?, ?, ?, ?, 2, ?, ?, ?)`,
    ['cnia-2027',
      "CNIA'2027 — Conférence nationale sur l'intelligence artificielle et ses applications",
      "CNIA'2027 — National Conference on Artificial Intelligence and its Applications",
      "La CNIA réunit chercheurs, doctorants et industriels autour des avancées récentes de l'intelligence artificielle : apprentissage automatique, traitement des langues, vision par ordinateur et IA de confiance. Deux journées de conférences plénières, sessions orales et posters.",
      'CNIA brings together researchers, PhD students and industry around recent advances in artificial intelligence: machine learning, NLP, computer vision and trustworthy AI. Two days of keynotes, oral sessions and posters.',
      "Fédérer la communauté nationale en IA, valoriser les travaux des doctorants, favoriser les collaborations université-entreprise et publier des actes indexés.",
      U.organisateur, E.info, cniaStart, cniaEnd, 'Université Badji Mokhtar - Annaba, campus Sidi Amar',
      'Amphithéâtre A, matériel de projection, pause-café (2 jours), impression des actes.',
      dt(-10, 8, 0), dt(20), dt(40), 'Article complet de 6 à 10 pages au format PDF, anonymisé (aucun nom ni affiliation dans le fichier).',
      dt(-30, 9, 12), dt(-15, 14, 2), dt(-35, 10, 0)],
  )).insertId;
  await exec('INSERT INTO mock_r13_reservations (reference, room_code, start_date, end_date, holder, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['R13-CNIA2027', 'AMPHI-A', cniaStart, cniaEnd, "CNIA'2027", nowSql()]);
  await exec(`INSERT INTO event_validations (event_id, level, decision, opinion, resources, decided_by, decided_at) VALUES (?, 'N2', 'approved', ?, ?, ?, ?)`,
    [ev1, "Intérêt scientifique avéré et thématique prioritaire pour la faculté. Avis favorable.", "Amphithéâtre A et appui logistique de la faculté.", U.doyen, dt(-20, 11, 30)]);
  await exec(`INSERT INTO event_validations (event_id, level, decision, opinion, allocated_budget, budget_code, decided_by, decided_at) VALUES (?, 'N3', 'approved', ?, 1500000, '2027-R6-0142', ?, ?)`,
    [ev1, 'Budget validé à hauteur de 1 500 000 DZD sur le chapitre manifestations scientifiques.', U.rectorat, dt(-15, 14, 2)]);
  await log(ev1, U.organisateur, 'event.created', 'event', ev1, dt(-35, 10, 0));
  await log(ev1, U.organisateur, 'event.submitted', 'event', ev1, dt(-30, 9, 12));
  await log(ev1, U.doyen, 'event.n2_approved', 'event', ev1, dt(-20, 11, 30), 'Avis favorable');
  await log(ev1, U.rectorat, 'event.n3_approved', 'event', ev1, dt(-15, 14, 2), 'Code budgétaire 2027-R6-0142');

  const themes1 = [];
  for (const [i, [fr, en]] of [
    ['Apprentissage automatique et apprentissage profond', 'Machine learning and deep learning'],
    ['Traitement automatique des langues (arabe, amazighe, français)', 'Natural language processing'],
    ['Vision par ordinateur et imagerie médicale', 'Computer vision and medical imaging'],
    ['IA de confiance, éthique et IA embarquée', 'Trustworthy, ethical and embedded AI'],
  ].entries()) themes1.push((await exec('INSERT INTO themes (event_id, title, title_en, position) VALUES (?, ?, ?, ?)', [ev1, fr, en, i])).insertId);
  for (const [cat, amount] of [['presenter', 6000], ['listener', 3500], ['student', 1500]]) {
    await exec('INSERT INTO event_fees (event_id, category, amount) VALUES (?, ?, ?)', [ev1, cat, amount]);
  }
  for (const [i, [label, w]] of [['Originalité', 30], ['Qualité scientifique et méthodologie', 40], ['Clarté de la rédaction', 20], ['Pertinence par rapport aux thèmes', 10]].entries()) {
    await exec('INSERT INTO review_criteria (event_id, label, weight, position) VALUES (?, ?, ?, ?)', [ev1, label, w, i]);
  }
  const committee1 = [
    [U.organisateur, 'chair', UBMA, 0], [U.brahimi, 'reviewer', UBMA, 0], [U.hamdi, 'reviewer', UBMA, 0],
    [U.aitali, 'reviewer', UBMA, 0], [U.evaluateur, 'reviewer', LYON, 1], [U.trabelsi, 'reviewer', TUNIS, 1],
  ];
  for (const [uid, role, aff, ext] of committee1) {
    await exec('INSERT INTO committee_members (event_id, user_id, role, affiliation, is_external, invited_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [ev1, uid, role, aff, ext, dt(-14, 9, 0), dt(-13, 9, 0)]);
  }

  // 12 soumissions de 3 institutions (UBMA, Constantine 1, USTHB)
  const papers1 = [
    ['belkacem', 0, 'Apprentissage fédéré respectueux de la vie privée pour les dossiers médicaux hospitaliers'],
    ['ziani', 2, 'Segmentation de tumeurs cérébrales par réseaux U-Net à attention multi-échelle'],
    ['belkacem', 3, "Explicabilité des modèles de détection d'intrusion par valeurs de Shapley"],
    ['ziani', 0, "Optimisation bayésienne des hyperparamètres pour l'apprentissage sur données tabulaires déséquilibrées"],
    ['boudjemaa', 1, "Reconnaissance d'entités nommées en arabe dialectal algérien par transformeurs"],
    ['mebarki', 2, "Détection précoce des maladies foliaires de l'olivier par vision embarquée"],
    ['boudjemaa', 1, 'Traduction automatique neuronale amazighe-français à faibles ressources'],
    ['mebarki', 3, 'Quantification de réseaux de neurones pour microcontrôleurs agricoles'],
    ['ouali', 0, 'Apprentissage par renforcement pour la gestion énergétique des bâtiments intelligents'],
    ['ouali', 1, 'Analyse de sentiments multilingue des réseaux sociaux algériens'],
    ['ouali', 2, 'Recalage d’images IRM par apprentissage auto-supervisé'],
    ['ouali', 3, 'Audit d’équité des systèmes de recrutement automatisé'],
  ];
  for (const [i, [authorKey, themeIdx, title]] of papers1.entries()) {
    const author = NAMES[authorKey];
    const coAuthor = { full_name: 'Doctorant(e) associé(e)', email: `doctorant${i + 1}@${author.email.split('@')[1]}`, affiliation: INST[authorKey] };
    const authors = [{ full_name: author.name, email: author.email, affiliation: INST[authorKey] }, coAuthor];
    const abstract = `Cette communication présente « ${title} ». Nous proposons une approche originale, évaluée sur des jeux de données publics et locaux, ` +
      'qui améliore significativement les performances par rapport à l’état de l’art tout en restant reproductible et peu coûteuse en calcul.';
    const keywords = 'intelligence artificielle, apprentissage, évaluation expérimentale';
    const pdf = await paperPdf({ title, abstract, authors, keywords });
    const stored = await storeSubmissionPdf(pdf);
    const created = dt(-9 + i * 0.5, 10, 15);
    const number = `R6-${ev1}-2027-${String(i + 1).padStart(3, '0')}`;
    const sid = (await exec(
      `INSERT INTO submissions (event_id, number, submitter_id, theme_id, title, abstract, keywords, status, current_version, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'submitted', 1, ?)`,
      [ev1, number, U[authorKey], themes1[themeIdx], title, abstract, keywords, created],
    )).insertId;
    for (const [p, a] of authors.entries()) {
      await exec('INSERT INTO submission_authors (submission_id, position, full_name, email, affiliation, is_corresponding) VALUES (?, ?, ?, ?, ?, ?)',
        [sid, p + 1, a.full_name, a.email, a.affiliation, p === 0 ? 1 : 0]);
    }
    await exec(`INSERT INTO submission_files (submission_id, version, kind, stored_name, anon_name, original_name, size_bytes, sha256, page_count, uploaded_at)
                VALUES (?, 1, 'initial', ?, ?, ?, ?, ?, 2, ?)`,
    [sid, stored.storedName, stored.anonName, `article-${i + 1}.pdf`, pdf.length, sha256(pdf), created]);
    await log(ev1, U[authorKey], 'submission.created', 'submission', sid, created, JSON.stringify({ number }));
  }
  console.log('✔ CNIA 2027 : 4 thèmes, comité de 6 (2 externes), 12 soumissions de 3 institutions.');

  // 30 inscrits (10 par catégorie) : 22 payés, 8 en attente
  const firstNames = ['Ahmed', 'Sara', 'Mourad', 'Imane', 'Walid', 'Lina', 'Hamza', 'Nour', 'Bilal', 'Asma', 'Karim', 'Ines', 'Fares', 'Rania', 'Sofiane'];
  const lastNames = ['Boukhari', 'Cherif', 'Mekki', 'Laouar', 'Saidi', 'Hadjadj', 'Benamara', 'Touati', 'Zerrouki', 'Amrani'];
  const insts = [UBMA, UMC, USTHB, 'Université 8 Mai 1945 - Guelma', 'Université de Skikda'];
  const fees = { presenter: 6000, listener: 3500, student: 1500 };
  let n = 0;
  for (const cat of ['presenter', 'listener', 'student']) {
    for (let k = 0; k < 10; k++) {
      n++;
      const name = `${firstNames[(n * 7) % firstNames.length]} ${lastNames[(n * 3) % lastNames.length]}`;
      const email = `participant${String(n).padStart(2, '0')}@exemple.dz`;
      const paid = k < 7 || (cat === 'student' && k < 8);
      const created = dt(-8 + n * 0.2, 9, 30);
      const ref = paid ? `TX-${created.slice(0, 10).replace(/-/g, '')}-${code(10)}` : null;
      const rid = (await exec(
        `INSERT INTO registrations (event_id, user_id, category, full_name, email, phone, institution, amount, status, access_token_hash, badge_code, transaction_ref, paid_at, created_at)
         VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [ev1, cat, name, email, `0550${String(100000 + n * 137).slice(0, 6)}`, insts[n % insts.length], fees[cat],
          paid ? 'paid' : 'pending_payment', sha256(randomBytes(32).toString('base64url')), code(20), ref, paid ? created : null, created],
      )).insertId;
      if (paid) {
        await exec(`INSERT INTO payment_attempts (registration_id, transaction_ref, gateway, amount, status, created_at, updated_at) VALUES (?, ?, ?, ?, 'succeeded', ?, ?)`,
          [rid, ref, ['SATIM', 'CIB', 'DAHABIA'][n % 3], fees[cat], created, created]);
      } else if (n % 2 === 0) {
        await exec(`INSERT INTO payment_attempts (registration_id, transaction_ref, gateway, amount, status, failure_reason, created_at, updated_at) VALUES (?, ?, 'CIB', ?, 'failed', ?, ?, ?)`,
          [rid, `TX-${created.slice(0, 10).replace(/-/g, '')}-${code(10)}`, fees[cat], 'Transaction refusée par la banque émettrice (simulation)', created, created]);
      }
      await log(ev1, null, 'registration.created', 'registration', rid, created);
    }
  }
  const off1 = (await exec(`INSERT INTO accommodation_offers (event_id, residence_name, total_places, price_per_night) VALUES (?, 'Résidence universitaire Sidi Achour', 15, 400)`, [ev1])).insertId;
  await exec(`INSERT INTO accommodation_offers (event_id, residence_name, total_places, price_per_night) VALUES (?, 'Résidence universitaire El Bouni (places limitées)', 2, 400)`, [ev1]);
  const regs1 = await query(`SELECT id FROM registrations WHERE event_id = ? AND status = 'paid' ORDER BY id LIMIT 4`, [ev1]);
  for (const r of regs1) await exec('INSERT INTO accommodation_bookings (offer_id, registration_id, nights, created_at) VALUES (?, ?, 2, ?)', [off1, r.id, nowSql()]);
  console.log('✔ CNIA 2027 : 30 inscrits (3 catégories), hébergement à quota.');

  // ================= Événement 2 : JECS 2026 (terminé, pour M7) =================
  const ev2 = (await exec(
    `INSERT INTO events (slug, type, title, title_en, description, objectives, organizer_id, entity_id, start_date, end_date, location,
                         room_code, room_reservation_ref, estimated_budget, allocated_budget, budget_code, status, cfp_open_date, cfp_deadline,
                         review_deadline, submission_format, reviewers_per_submission, assignment_done_at, submitted_at, published_at, created_at)
     VALUES (?, 'journee_etude', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SALLE-LRI', 'R13-JECS2026', 350000, 300000, '2026-R6-0087', 'validated', ?, ?, ?, ?, 2, ?, ?, ?, ?)`,
    ['jecs-2026', "Journée d'étude « Cybersécurité des systèmes d'information » (JECS 2026)", 'Study day on information systems cybersecurity (JECS 2026)',
      "Une journée d'échanges entre chercheurs et RSSI sur la détection d'intrusions, la cryptographie appliquée et la sécurité du cloud.",
      'Faire le point sur les menaces actuelles et diffuser les travaux du laboratoire LRI auprès des partenaires socio-économiques.',
      U.directeur, E.lri, dateOnly(-6), dateOnly(-6), 'Laboratoire LRI - Université Badji Mokhtar, Annaba',
      dt(-90, 8, 0), dt(-50), dt(-30), 'Article de 4 à 8 pages, PDF anonymisé.', dt(-49, 8, 0), dt(-120, 9, 0), dt(-100, 9, 0), dt(-125, 9, 0)],
  )).insertId;
  await exec('INSERT INTO mock_r13_reservations (reference, room_code, start_date, end_date, holder, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ['R13-JECS2026', 'SALLE-LRI', dateOnly(-6), dateOnly(-6), 'JECS 2026', nowSql()]);
  await exec(`INSERT INTO event_validations (event_id, level, decision, opinion, decided_by, decided_at) VALUES (?, 'N2', 'approved', 'Avis favorable de la faculté.', ?, ?)`, [ev2, U.doyen, dt(-110, 10, 0)]);
  await exec(`INSERT INTO event_validations (event_id, level, decision, opinion, allocated_budget, budget_code, decided_by, decided_at) VALUES (?, 'N3', 'approved', 'Budget alloué.', 300000, '2026-R6-0087', ?, ?)`, [ev2, U.rectorat, dt(-100, 9, 0)]);
  await log(ev2, U.directeur, 'event.created', 'event', ev2, dt(-125, 9, 0));
  await log(ev2, U.directeur, 'event.submitted', 'event', ev2, dt(-120, 9, 0));
  await log(ev2, U.doyen, 'event.n2_approved', 'event', ev2, dt(-110, 10, 0));
  await log(ev2, U.rectorat, 'event.n3_approved', 'event', ev2, dt(-100, 9, 0));
  const th2a = (await exec(`INSERT INTO themes (event_id, title, title_en, position) VALUES (?, 'Détection d''intrusions et analyse de logs', 'Intrusion detection', 0)`, [ev2])).insertId;
  const th2b = (await exec(`INSERT INTO themes (event_id, title, title_en, position) VALUES (?, 'Cryptographie appliquée et sécurité du cloud', 'Applied cryptography and cloud security', 1)`, [ev2])).insertId;
  for (const [cat, amount] of [['presenter', 2000], ['listener', 1000], ['student', 500]]) await exec('INSERT INTO event_fees (event_id, category, amount) VALUES (?, ?, ?)', [ev2, cat, amount]);
  const crit2 = [];
  for (const [i, [label, w]] of [['Originalité', 40], ['Rigueur scientifique', 40], ['Clarté', 20]].entries()) {
    crit2.push({ id: (await exec('INSERT INTO review_criteria (event_id, label, weight, position) VALUES (?, ?, ?, ?)', [ev2, label, w, i])).insertId, w });
  }
  for (const [uid, role, aff, ext] of [[U.directeur, 'chair', UBMA, 0], [U.evaluateur, 'reviewer', LYON, 1], [U.trabelsi, 'reviewer', TUNIS, 1], [U.brahimi, 'reviewer', UBMA, 0]]) {
    await exec('INSERT INTO committee_members (event_id, user_id, role, affiliation, is_external, invited_at, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [ev2, uid, role, aff, ext, dt(-95, 9, 0), dt(-94, 9, 0)]);
  }
  const papers2 = [
    ['boudjemaa', th2a, "Détection d'attaques DDoS par apprentissage profond sur flux NetFlow", [U.evaluateur, U.brahimi]],
    ['ouali', th2a, 'Corrélation de journaux hétérogènes pour la détection de menaces persistantes', [U.trabelsi, U.brahimi]],
    ['mebarki', th2b, 'Chiffrement homomorphe partiel pour le calcul sécurisé dans le cloud', [U.evaluateur, U.trabelsi]],
    ['ziani', th2b, 'Gestion des clés pour les réseaux de capteurs sans fil à ressources limitées', [U.evaluateur, U.trabelsi]],
  ];
  const sessionId = (await exec(`INSERT INTO program_sessions (event_id, title, day, start_time, end_time, room, chair_name) VALUES (?, 'Session 1 — Sécurité des réseaux et du cloud', ?, '09:30', '12:30', 'Salle de séminaires du LRI', 'Pr. Rachid Mansouri')`, [ev2, dateOnly(-6)])).insertId;
  for (const [i, [authorKey, themeId, title, reviewers]] of papers2.entries()) {
    const author = NAMES[authorKey];
    const authors = [{ full_name: author.name, email: author.email, affiliation: INST[authorKey] }];
    const abstract = `Nous présentons « ${title} ». L'approche proposée est évaluée expérimentalement et comparée aux méthodes de référence, avec des gains significatifs en précision et en coût.`;
    const pdf = await paperPdf({ title, abstract, authors, keywords: 'cybersécurité, sécurité, évaluation' });
    const s1 = await storeSubmissionPdf(pdf);
    const finalPdf = await paperPdf({ title: `${title} (version finale)`, abstract, authors, keywords: 'cybersécurité, sécurité, évaluation' });
    const s2 = await storeSubmissionPdf(finalPdf);
    const number = `R6-${ev2}-2026-${String(i + 1).padStart(3, '0')}`;
    const sid = (await exec(
      `INSERT INTO submissions (event_id, number, submitter_id, theme_id, title, abstract, keywords, status, decision, decided_by, decided_at, current_version, has_final, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'cybersécurité, sécurité, évaluation', 'accepted', 'accepted', ?, ?, 2, 1, ?)`,
      [ev2, number, U[authorKey], themeId, title, abstract, U.directeur, dt(-25, 10, 0), dt(-60, 10, 0)],
    )).insertId;
    await exec('INSERT INTO submission_authors (submission_id, position, full_name, email, affiliation, is_corresponding) VALUES (?, 1, ?, ?, ?, 1)', [sid, author.name, author.email, INST[authorKey]]);
    await exec(`INSERT INTO submission_files (submission_id, version, kind, stored_name, anon_name, original_name, size_bytes, sha256, page_count, uploaded_at) VALUES (?, 1, 'initial', ?, ?, 'article.pdf', ?, ?, 2, ?)`,
      [sid, s1.storedName, s1.anonName, pdf.length, sha256(pdf), dt(-60, 10, 0)]);
    await exec(`INSERT INTO submission_files (submission_id, version, kind, stored_name, anon_name, original_name, size_bytes, sha256, page_count, uploaded_at) VALUES (?, 2, 'final', ?, ?, 'article-final.pdf', ?, ?, 2, ?)`,
      [sid, s2.storedName, s2.anonName, finalPdf.length, sha256(finalPdf), dt(-15, 10, 0)]);
    for (const [k, rid] of reviewers.entries()) {
      const scores = crit2.map((c, j) => 6 + ((i + j + k) % 4));
      const overall = Math.round((scores.reduce((a, s, j) => a + s * crit2[j].w, 0) / crit2.reduce((a, c) => a + c.w, 0)) * 100) / 100;
      const aid = (await exec(
        `INSERT INTO review_assignments (submission_id, reviewer_id, status, assigned_at, due_at, overall_score, comment_to_authors, comment_confidential, completed_at)
         VALUES (?, ?, 'completed', ?, ?, ?, ?, ?, ?)`,
        [sid, rid, dt(-49, 8, 0), dt(-30), overall, 'Travail solide et bien présenté. Préciser le protocole expérimental et discuter les limites.', 'Recommandation : acceptation.', dt(-35, 10, 0)],
      )).insertId;
      for (const [j, c] of crit2.entries()) await exec('INSERT INTO review_scores (assignment_id, criterion_id, score) VALUES (?, ?, ?)', [aid, c.id, scores[j]]);
    }
    await exec('INSERT INTO program_items (session_id, submission_id, presenter_name, start_time, end_time) VALUES (?, ?, ?, ?, ?)',
      [sessionId, sid, author.name, `${String(9 + Math.floor((30 + i * 40) / 60)).padStart(2, '0')}:${String((30 + i * 40) % 60).padStart(2, '0')}`,
        `${String(9 + Math.floor((70 + i * 40) / 60)).padStart(2, '0')}:${String((70 + i * 40) % 60).padStart(2, '0')}`]);
  }
  for (let k = 1; k <= 10; k++) {
    const cat = k <= 4 ? 'presenter' : k <= 7 ? 'listener' : 'student';
    const amount = { presenter: 2000, listener: 1000, student: 500 }[cat];
    const created = dt(-20 + k, 10, 0);
    const ref = `TX-${created.slice(0, 10).replace(/-/g, '')}-${code(10)}`;
    const present = k <= 7 ? 1 : 0;
    const rid = (await exec(
      `INSERT INTO registrations (event_id, user_id, category, full_name, email, institution, amount, status, access_token_hash, badge_code, transaction_ref, paid_at, present, checked_in_at, checked_in_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [ev2, k === 8 ? U.etudiant : null, cat, k === 8 ? 'Yacine Djebbar' : `${firstNames[k]} ${lastNames[k % lastNames.length]}`,
        k === 8 ? 'etudiant@univ-annaba.dz' : `jecs.participant${k}@exemple.dz`, insts[k % insts.length], amount,
        sha256(randomBytes(32).toString('base64url')), code(20), ref, created, present, present ? `${dateOnly(-6)} 08:${String(10 + k).padStart(2, '0')}:00` : null,
        present ? U.ats : null, created],
    )).insertId;
    await exec(`INSERT INTO payment_attempts (registration_id, transaction_ref, gateway, amount, status, created_at, updated_at) VALUES (?, ?, 'SATIM', ?, 'succeeded', ?, ?)`, [rid, ref, amount, created, created]);
  }
  console.log("✔ JECS 2026 (terminée) : 4 communications acceptées avec versions finales, 10 inscrits dont 7 présents.");

  await exec(`INSERT INTO notifications (user_id, email, subject, body, link, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [U.organisateur, NAMES.organisateur.email, 'Bienvenue sur la plateforme R6', "Votre conférence CNIA'2027 est publiée et l'appel à communications est ouvert.", '/app.html#/events/' + ev1, nowSql()]);

  console.log('\nComptes de démonstration (mot de passe : Demo@2026!)');
  for (const [k, e, nme, role] of users.slice(0, 13)) console.log(`  ${role.padEnd(4)} ${e.padEnd(34)} ${nme}${k === 'evaluateur' ? ' (évaluateur externe)' : ''}${k === 'auteur' ? ' (auteur externe)' : ''}`);
}

main()
  .then(() => pool().end())
  .catch(async (err) => {
    console.error('✖ Échec du seed :', err);
    try { await pool().end(); } catch { /* ignoré */ }
    process.exit(1);
  });
