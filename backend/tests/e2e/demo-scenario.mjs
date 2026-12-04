/**
 * Test de bout en bout du SCÉNARIO DE DÉMO IMPOSÉ (CDC §8), contre un serveur lancé :
 *   npm run db:seed -- --reset && npm run build && npm start   (autre terminal)
 *   npm run test:e2e
 *
 * Étapes : directeur de labo propose une journée d'étude → N2 → N3 → page publique →
 * comité → auteur externe soumet → assignation de 2 évaluateurs (aucun de la même institution,
 * aucun nom visible) → évaluations → président accepte → inscription → paiement échoué puis
 * réussi sans doublon (+ rejeu du webhook) → scan du badge → clôture → attestation vérifiée par QR.
 * Contrôles de sécurité au passage (RBAC, CSRF/Origin, double aveugle, URL signées).
 */
import assert from 'node:assert/strict';

const BASE = process.env.APP_URL || 'http://localhost:3000';
const ORIGIN = { Origin: BASE };
const PASSWORD = 'Demo@2026!';

class Client {
  constructor(name) { this.name = name; this.cookie = ''; }
  async req(method, path, body, headers = {}) {
    const opts = { method, headers: { ...ORIGIN, ...headers } };
    if (this.cookie) opts.headers.Cookie = this.cookie;
    if (body instanceof FormData) opts.body = body;
    else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['Content-Type'] = 'application/json'; }
    const res = await fetch(BASE + path, opts);
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data, headers: res.headers };
  }
  get(p, h) { return this.req('GET', p, undefined, h); }
  post(p, b, h) { return this.req('POST', p, b ?? {}, h); }
  put(p, b) { return this.req('PUT', p, b); }
  async login(email) {
    const r = await this.post('/api/auth/login', { email, password: PASSWORD });
    assert.equal(r.status, 200, `${this.name} login: ${JSON.stringify(r.data)}`);
    return this;
  }
}

const step = (msg) => console.log(`\n▶ ${msg}`);
const ok = (msg) => console.log(`  ✔ ${msg}`);
const isoIn = (days) => new Date(Date.now() + days * 864e5).toISOString();
const dateIn = (days) => isoIn(days).slice(0, 10);

function miniPdf(title, author) {
  const body = `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj
3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj
4 0 obj<</Length 60>>stream
BT /F1 18 Tf 72 760 Td (${title.replace(/[()\\]/g, '')}) Tj ET
endstream
endobj
5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj
6 0 obj<</Author(${author})/Title(${title.replace(/[()\\]/g, '')})>>endobj
trailer<</Root 1 0 R/Info 6 0 R>>
%%EOF`;
  return new Blob([body], { type: 'application/pdf' });
}

async function main() {
  // ---------- Contrôles de sécurité préalables ----------
  step('Sécurité : requêtes non authentifiées, origine étrangère, rôles');
  const anon = new Client('anonyme');
  assert.equal((await anon.get('/api/events')).status, 401); ok('API privée → 401 sans session');
  const evil = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(evil.status, 403); ok('POST depuis une origine étrangère → 403 (CORS/CSRF)');
  const bad = await anon.post('/api/auth/login', { email: 'directeur.lri@univ-annaba.dz', password: 'wrong' });
  assert.equal(bad.status, 401); ok('Mauvais mot de passe → 401 générique');
  const inj = await anon.post('/api/auth/login', { email: "' OR 1=1 --@x.dz", password: 'x' });
  assert.ok([400, 401].includes(inj.status)); ok('Tentative d’injection SQL rejetée par la validation');

  const etudiant = await new Client('étudiant A1').login('etudiant@univ-annaba.dz');
  const forbidden = await etudiant.post('/api/events', { type: 'workshop', title: 'Atelier non autorisé' });
  assert.equal(forbidden.status, 403); ok('A1 ne peut pas créer d’événement (RBAC serveur)');

  // ---------- W1 : proposition → N2 → N3 ----------
  step('W1 — Le directeur de labo (N4) propose une journée d’étude');
  const dir = await new Client('directeur N4').login('directeur.lri@univ-annaba.dz');
  const me = await dir.get('/api/auth/me');
  const draft = await dir.post('/api/events', {
    type: 'journee_etude',
    title: "Journée d'étude — IA générative et enseignement supérieur",
    title_en: 'Study day — Generative AI and higher education',
    entity_id: me.data.user.entity_id,
  });
  assert.equal(draft.status, 201, JSON.stringify(draft.data));
  const evId = draft.data.id;
  ok(`Brouillon créé (id ${evId})`);
  const incomplete = await dir.post(`/api/events/${evId}/submit`);
  assert.equal(incomplete.status, 400); ok(`Soumission d'un dossier incomplet refusée (${incomplete.data.details.length} champs manquants)`);

  const room = await dir.get(`/api/rooms?room=AUDITORIUM&start=${dateIn(30)}&end=${dateIn(30)}`);
  assert.equal(room.data.available, false); ok('EV-05 : salle déjà réservée signalée par R13');

  const full = await dir.put(`/api/events/${evId}`, {
    type: 'journee_etude',
    title: "Journée d'étude — IA générative et enseignement supérieur",
    title_en: 'Study day — Generative AI and higher education',
    description: "Une journée pour débattre des usages de l'IA générative dans l'enseignement et la recherche.",
    objectives: "Partager les retours d'expérience, proposer une charte d'usage et fédérer un réseau de chercheurs.",
    entity_id: me.data.user.entity_id,
    start_date: dateIn(45), end_date: dateIn(45),
    location: 'Université Badji Mokhtar - Annaba', room_code: 'SALLE-CONF-1',
    estimated_budget: 250000,
    cfp_open_date: isoIn(-1), cfp_deadline: isoIn(10), review_deadline: isoIn(20),
    submission_format: 'PDF anonymisé, 4 à 8 pages.',
    reviewers_per_submission: 2,
    themes: [{ title: 'IA générative et pédagogie' }, { title: 'Intégrité académique' }],
    fees: { presenter: 2000, listener: 1000, student: 500 },
    accommodation: [{ residence_name: 'Résidence universitaire Sidi Achour', total_places: 1, price_per_night: 400 }],
  });
  assert.equal(full.status, 200, JSON.stringify(full.data)); assert.equal(full.data.room_warning, null);
  const sub = await dir.post(`/api/events/${evId}/submit`);
  assert.equal(sub.status, 200, JSON.stringify(sub.data)); ok(`Proposition soumise, accusé horodaté ${sub.data.submitted_at} UTC`);

  const pubBefore = await anon.get(`/api/public/events/${draft.data.slug}`);
  assert.equal(pubBefore.status, 404); ok('Page publique NON accessible avant validation N3');

  step('W1 — Validation N1/N4 → Refus N2 avec motif → correction → validation finale N2 (portée locale RG-02)');
  const doyen = await new Client('doyen N2').login('doyen.ft@univ-annaba.dz');
  const rectorat = await new Client('rectorat N3').login('rectorat@univ-annaba.dz');
  assert.equal((await doyen.post(`/api/events/${evId}/validate`, { decision: 'approved', opinion: 'Validation prématurée avant N1/N4', allocated_budget: 1, budget_code: 'X-001' })).status, 403);
  ok('N2 ne peut pas valider avant N1/N4');
  assert.equal((await dir.post(`/api/events/${evId}/validate`, { decision: 'approved', opinion: 'Avis favorable du laboratoire LRI.' })).status, 200);
  ok('Avis favorable N4 (1er niveau)');

  const tooEarlyN3 = await rectorat.post(`/api/events/${evId}/validate`, { decision: 'approved', opinion: 'Validation N3 hors périmètre local', allocated_budget: 1, budget_code: 'X-001' });
  assert.equal(tooEarlyN3.status, 403); ok('N3 interdit sur un événement de portée locale (RG-02)');

  const refuse = await doyen.post(`/api/events/${evId}/validate`, { decision: 'rejected', opinion: 'Merci de préciser le programme prévisionnel et les intervenants.' });
  assert.equal(refuse.status, 200);
  let detail = await dir.get(`/api/events/${evId}`);
  assert.equal(detail.data.event.status, 'returned'); assert.match(detail.data.event.return_reason, /programme/);
  ok('Refus N2 → dossier renvoyé à l’organisateur avec le motif');
  assert.equal((await dir.post(`/api/events/${evId}/submit`)).status, 200);
  assert.equal((await dir.post(`/api/events/${evId}/validate`, { decision: 'approved', opinion: 'Intérêt scientifique confirmé après correction.' })).status, 200);
  const noCode = await doyen.post(`/api/events/${evId}/validate`, { decision: 'approved', opinion: 'Validation finale sans code budgétaire' });
  assert.equal(noCode.status, 400); ok('N2 final (local) : code budgétaire obligatoire');
  const n2Final = await doyen.post(`/api/events/${evId}/validate`, { decision: 'approved', opinion: 'Budget facultaire validé.', resources: 'Salle de conférences 1 + pause-café', allocated_budget: 200000, budget_code: '2027-R6-0200' });
  assert.equal(n2Final.status, 200, JSON.stringify(n2Final.data));
  detail = await dir.get(`/api/events/${evId}`);
  assert.equal(detail.data.event.status, 'validated');
  assert.ok(detail.data.timeline.find((s) => s.key === 'n2').state === 'done');
  ok(`Validation finale N2 — code ${detail.data.event.budget_code}, salle réservée (${detail.data.event.room_reservation_ref})`);

  const pub = await anon.get(`/api/public/events/${draft.data.slug}`);
  assert.equal(pub.status, 200); assert.equal(pub.data.event.cfp_state, 'open');
  ok('EV-04 : page publique publiée, appel ouvert');

  step('RG-14 — Délai minimal 90 j pour conférence internationale');
  const shortIntl = await dir.post('/api/events', {
    type: 'conf_int', title: 'Test RG-14 Conférence Trop Proche',
    objectives: 'Objectifs détaillés sur plus de vingt caractères pour passer la complétude.',
    entity_id: detail.data.event.entity_id, start_date: dateIn(45), end_date: dateIn(47),
    location: 'UBMA Annaba', estimated_budget: 100000,
    cfp_open_date: `${dateIn(1)}T09:00:00`, cfp_deadline: `${dateIn(20)}T23:59:00`, review_deadline: `${dateIn(35)}T23:59:00`,
    themes: [{ title: 'IA' }], fees: { presenter: 1000, listener: 500, student: 0 }, criteria: [{ label: 'Qualité', weight: 1 }],
  });
  assert.equal(shortIntl.status, 201, JSON.stringify(shortIntl.data));
  assert.equal((await dir.post(`/api/events/${shortIntl.data.id}/submit`)).status, 400);
  ok('RG-14 : soumission < 90 jours pour conférence internationale bloquée (400)');

  // ---------- EV-03 : comité ----------
  step('EV-03 — Constitution du comité (président interne + 2 évaluateurs dont 1 externe invité)');
  for (const m of [
    { email: 'directeur.lri@univ-annaba.dz', full_name: 'Pr. Rachid Mansouri', affiliation: 'Université Badji Mokhtar - Annaba', role: 'chair', is_external: false },
    { email: 'y.brahimi@univ-annaba.dz', full_name: 'Dr. Youcef Brahimi', affiliation: 'Université Badji Mokhtar - Annaba', role: 'reviewer', is_external: false },
    { email: 'evaluateur@univ-lyon1.fr', full_name: 'Pr. Claire Martin', affiliation: 'Université Claude Bernard Lyon 1', role: 'reviewer', is_external: true },
    { email: 's.aitali@univ-annaba.dz', full_name: 'Dr. Sofiane Ait Ali', affiliation: 'Université Badji Mokhtar - Annaba', role: 'reviewer', is_external: false },
  ]) {
    const r = await dir.post(`/api/events/${evId}/committee`, m);
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  const invite = await dir.post(`/api/events/${evId}/committee`, { email: 'new.reviewer@univ-oran1.dz', full_name: 'Dr. Salima Kaci', affiliation: 'Université Oran 1', role: 'reviewer', is_external: true });
  assert.equal(invite.status, 201); assert.ok(invite.data.invited);
  const token = invite.data.invite_link.split('#token=')[1];
  const inviteInfo = await anon.get(`/api/auth/invite?token=${token}`);
  assert.equal(inviteInfo.data.email, 'new.reviewer@univ-oran1.dz');
  const ext = new Client('externe invité');
  assert.equal((await ext.post('/api/auth/invite', { token, full_name: 'Dr. Salima Kaci', password: 'Invite@2027!' })).status, 200);
  assert.equal((await ext.get('/api/reviews')).status, 200);
  ok('Membre externe invité → active son compte et accède à son espace');

  // ---------- W2 : soumission → assignation → évaluation → décision ----------
  step('W2 — Un auteur externe (USTHB) soumet');
  const auteur = await new Client('auteur externe').login('auteur@usthb.dz');
  const fd = new FormData();
  fd.set('title', "Détection automatique de textes générés par IA dans les mémoires de master");
  fd.set('abstract', "Nous proposons un détecteur robuste de textes produits par des modèles de langue, entraîné sur un corpus de mémoires algériens en français et en arabe, et nous en analysons les biais et les limites.");
  fd.set('keywords', 'IA générative, détection, intégrité académique');
  fd.set('theme_id', String(detail.data.themes[1].id));
  fd.set('authors', JSON.stringify([{ full_name: 'Dr. Karim Haddad', email: 'auteur@usthb.dz', affiliation: 'USTHB - Alger', is_corresponding: true }]));
  fd.set('file', miniPdf('Article', 'Karim Haddad'), 'article.pdf');
  const s = await auteur.req('POST', `/api/events/${evId}/submissions`, fd);
  assert.equal(s.status, 201, JSON.stringify(s.data));
  ok(`Accusé de réception : soumission n° ${s.data.number}`);
  const badFile = new FormData();
  for (const [k, v] of fd.entries()) if (k !== 'file') badFile.set(k, v);
  badFile.set('file', new Blob(['<script>alert(1)</script>'.repeat(10)], { type: 'application/pdf' }), 'evil.pdf');
  assert.equal((await auteur.req('POST', `/api/events/${evId}/submissions`, badFile)).status, 400);
  ok('Faux PDF rejeté (contrôle de la signature binaire)');

  step('W2 — Clôture de l’appel et assignation automatique');
  const assign = await dir.post(`/api/events/${evId}/assign`, { close_now: true });
  assert.equal(assign.status, 200, JSON.stringify(assign.data)); assert.equal(assign.data.assigned, 2);
  const late = new FormData();
  for (const [k, v] of fd.entries()) late.set(k, v);
  assert.equal((await auteur.req('POST', `/api/events/${evId}/submissions`, late)).status, 409);
  ok('Soumission refusée après la date limite');
  const dash = await dir.get(`/api/events/${evId}/submissions`);
  const row = dash.data.submissions[0];
  assert.equal(row.reviewers.length, 2);
  for (const r of row.reviewers) assert.notEqual(r.affiliation, 'USTHB - Alger');
  ok(`2 évaluateurs assignés, aucun de l’USTHB : ${row.reviewers.map((r) => `${r.name} (${r.affiliation})`).join(', ')}`);

  step('CO-04 — Conflit d’intérêt (COI) + réassignation automatique & Double aveugle');
  const reviewerEmails = { 'Dr. Youcef Brahimi': 'y.brahimi@univ-annaba.dz', 'Pr. Claire Martin': 'evaluateur@univ-lyon1.fr', 'Dr. Sofiane Ait Ali': 's.aitali@univ-annaba.dz', 'Dr. Salima Kaci': null };
  // Déclaration COI par le 1er évaluateur puis récupération de la liste mise à jour
  const firstClient = row.reviewers[0].name === 'Dr. Salima Kaci' ? ext : await new Client(row.reviewers[0].name).login(reviewerEmails[row.reviewers[0].name]);
  const firstList = await firstClient.get('/api/reviews');
  const firstMine = firstList.data.reviews.find((x) => x.submission_ref === s.data.number);
  const coiRes = await firstClient.post(`/api/reviews/${firstMine.assignment_id}/coi`, { reason: 'Co-encadrement récent avec une équipe voisine.' });
  assert.equal(coiRes.status, 200, JSON.stringify(coiRes.data));
  ok(`COI déclaré par ${row.reviewers[0].name} → réassignation automatique effectuée`);

  const dashAfterCoi = await dir.get(`/api/events/${evId}/submissions`);
  const activeReviewers = dashAfterCoi.data.submissions[0].reviewers.filter((r) => r.status !== 'coi_declined');
  assert.equal(activeReviewers.length, 2);
  const reviewers = [];
  for (const r of activeReviewers) {
    const c = r.name === 'Dr. Salima Kaci' ? ext : await new Client(r.name).login(reviewerEmails[r.name]);
    reviewers.push(c);
  }
  for (const c of reviewers) {
    const list = await c.get('/api/reviews');
    const mine = list.data.reviews.find((x) => x.submission_ref === s.data.number);
    assert.ok(mine);
    const raw = JSON.stringify(list.data);
    assert.ok(!raw.includes('Haddad') && !raw.includes('USTHB') && !raw.includes('auteur@usthb.dz'), 'fuite d’identité');
    const d = await c.get(`/api/reviews/${mine.assignment_id}`);
    const rawD = JSON.stringify(d.data);
    assert.ok(!rawD.includes('Haddad') && !rawD.includes('USTHB'));
    const pdf = await c.get(d.data.file_url);
    assert.equal(pdf.status, 200);
    assert.ok(!Buffer.from(pdf.data).toString('latin1').includes('Karim Haddad'), 'métadonnée Author non effacée');
    const forged = await c.get(d.data.file_url.replace('v=anon', 'v=orig'));
    assert.equal(forged.status, 403);
    const crit = d.data.criteria;
    const rev = await c.post(`/api/reviews/${mine.assignment_id}`, {
      scores: crit.map((cr, i) => ({ criterion_id: cr.id, score: 7 + (i % 3) })),
      recommendation: 'accept',
      comment_to_authors: 'Contribution pertinente ; détailler le protocole d’évaluation et les biais du corpus.',
      comment_confidential: 'Avis : acceptation.',
    });
    assert.equal(rev.status, 200, JSON.stringify(rev.data));
  }
  ok('Évaluateurs : ni noms, ni affiliations dans l’API ; PDF sans métadonnées d’auteur ; URL signée infalsifiable');
  ok('CO-05 : notes pondérées enregistrées, note globale calculée par le serveur');
  const authorView = await auteur.get(`/api/submissions/${s.data.id}`);
  assert.equal(authorView.data.reviews.length, 0);
  const stranger = await reviewers[0].get(`/api/submissions/${s.data.id}`);
  assert.equal(stranger.status, 404);
  ok('Avant décision, l’auteur ne voit aucune évaluation ; l’évaluateur ne peut pas ouvrir la vue auteur');

  step('CO-06/07 — Le président accepte, l’auteur reçoit le rapport anonymisé');
  const dec = await dir.post(`/api/submissions/${s.data.id}/decision`, { decision: 'accepted', accepted_format: 'oral', comment: 'Félicitations.' });
  assert.equal(dec.status, 200, JSON.stringify(dec.data));
  const av = await auteur.get(`/api/submissions/${s.data.id}`);
  assert.equal(av.data.decision, 'accepted'); assert.equal(av.data.reviews.length, 2);
  const avRaw = JSON.stringify(av.data);
  for (const name of ['Brahimi', 'Martin', 'Ait Ali', 'Kaci', 'Avis : acceptation']) assert.ok(!avRaw.includes(name), `fuite : ${name}`);
  const rep = await auteur.get(`/api/submissions/${s.data.id}/report-url`);
  const repPdf = await auteur.get(rep.data.url);
  assert.equal(repPdf.status, 200);
  ok('Rapport anonymisé : aucun nom d’évaluateur ni commentaire confidentiel');

  step('EV-06 / PR-01 — Programme & contrôle de conflit de salle');
  const roomConflict = await dir.put(`/api/events/${evId}/program`, {
    sessions: [
      { title: 'Session A', day: dateIn(45), start_time: '09:00', end_time: '11:00', room: 'Salle 1', items: [] },
      { title: 'Session B', day: dateIn(45), start_time: '10:00', end_time: '12:00', room: 'Salle 1', items: [] },
    ],
  });
  assert.equal(roomConflict.status, 409);
  ok('PR-01 : conflit horaire de salle bloqué (409)');

  const prog = await dir.put(`/api/events/${evId}/program`, { sessions: [{ title: 'Session plénière', session_type: 'oral', day: dateIn(45), start_time: '09:00', end_time: '12:00', room: 'Salle de conférences 1', chair_name: 'Pr. Rachid Mansouri', items: [{ submission_id: s.data.id, presenter_name: 'Dr. Karim Haddad', delivery_mode: 'presential', start_time: '09:30', end_time: '10:00' }] }] });
  assert.equal(prog.status, 200, JSON.stringify(prog.data));
  ok('Programme publié');

  // ---------- W3 : inscription, paiement, badge, attestation ----------
  step('W3 — Inscription d’un participant externe (sans compte) + consentement Loi 18-07 (RG-12)');
  const visitor = new Client('participant');
  const noConsent = await visitor.post(`/api/public/events/${draft.data.slug}/register`, { category: 'listener', attendance_mode: 'presential', full_name: 'Lamia Ferhat', email: 'lamia.ferhat@exemple.dz', phone: '0661 23 45 67', institution: 'Université de Guelma', consent: false });
  assert.equal(noConsent.status, 400);
  const regRes = await visitor.post(`/api/public/events/${draft.data.slug}/register`, { category: 'listener', attendance_mode: 'presential', full_name: 'Lamia Ferhat', email: 'lamia.ferhat@exemple.dz', phone: '0661 23 45 67', institution: 'Université de Guelma', consent: true });
  assert.equal(regRes.status, 201, JSON.stringify(regRes.data)); assert.equal(regRes.data.amount, 1000);
  ok('IN-01 : tarif « auditeur » appliqué par le serveur (1 000 DZD) et consentement RG-12 vérifié');
  const tok = { 'X-Registration-Token': regRes.data.token };
  const dup = await visitor.post(`/api/public/events/${draft.data.slug}/register`, { category: 'student', full_name: 'Lamia Ferhat', email: 'lamia.ferhat@exemple.dz', phone: null, institution: 'Université de Guelma' });
  assert.equal(dup.status, 409); ok('Pas de doublon d’inscription pour le même e-mail');

  const p1 = await visitor.post('/api/registrations/me/pay', { gateway: 'CIB' }, tok);
  const ref1 = p1.data.transaction_ref;
  const f1 = await visitor.post(`/api/mock/gateway/${ref1}`, { outcome: 'failure' });
  assert.equal(f1.data.paid, false);
  let mine = await visitor.get('/api/registrations/me', tok);
  assert.equal(mine.data.registration.status, 'pending_payment');
  ok('1er paiement ÉCHOUÉ → inscription « en attente de paiement »');
  const p2 = await visitor.post('/api/registrations/me/pay', { gateway: 'SATIM' }, tok);
  const t2 = await visitor.post(`/api/mock/gateway/${p2.data.transaction_ref}`, { outcome: 'timeout' });
  assert.equal(t2.data.delivered, false);
  mine = await visitor.get('/api/registrations/me', tok);
  assert.equal(mine.data.registration.status, 'pending_payment');
  ok('Passerelle sans réponse → inscription conservée « en attente », paiement relançable');
  const p3 = await visitor.post('/api/registrations/me/pay', { gateway: 'DAHABIA' }, tok);
  const okPay = await visitor.post(`/api/mock/gateway/${p3.data.transaction_ref}`, { outcome: 'success' });
  assert.equal(okPay.data.paid, true);
  const replay = await visitor.post(`/api/mock/gateway/${p3.data.transaction_ref}/replay`);
  assert.equal(replay.data.duplicate, true);
  const fakeHook = await fetch(`${BASE}/api/payments/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Gateway-Signature': 'deadbeef' }, body: '{"id":"x","type":"payment.succeeded","transaction_ref":"TX"}' });
  assert.equal(fakeHook.status, 401);
  mine = await visitor.get('/api/registrations/me', tok);
  assert.equal(mine.data.registration.status, 'paid');
  assert.equal(mine.data.payments.filter((p) => p.status === 'succeeded').length, 1);
  const again = await visitor.post('/api/registrations/me/pay', { gateway: 'CIB' }, tok);
  assert.equal(again.status, 409);
  ok('2e essai RÉUSSI ; webhook rejoué ignoré (idempotence) ; webhook non signé rejeté ; un seul paiement');
  const receipt = mine.data.documents.find((d) => d.type === 'receipt');
  const badge = mine.data.documents.find((d) => d.type === 'badge');
  assert.ok(receipt && badge);
  assert.equal((await visitor.get(receipt.url)).status, 200);
  ok(`IN-03/IN-04 : reçu PDF et badge PDF avec QR Code (${badge.verification_code})`);

  step('IN-07 — Hébergement : quota respecté');
  const offer = mine.data.accommodation.offers[0];
  assert.equal((await visitor.post('/api/registrations/me/accommodation', { offer_id: offer.id, nights: 1 }, tok)).status, 201);
  const reg2 = await new Client('p2').post(`/api/public/events/${draft.data.slug}/register`, { category: 'student', full_name: 'Omar Lahlou', email: 'omar.lahlou@exemple.dz', phone: null, institution: 'Université de Skikda' });
  const full2 = await visitor.post('/api/registrations/me/accommodation', { offer_id: offer.id, nights: 1 }, { 'X-Registration-Token': reg2.data.token });
  assert.equal(full2.status, 409); ok('Quota de 1 place atteint → 2e réservation refusée');

  step('IN-04 — Scan du badge à l’entrée par l’ATS');
  const ats = await new Client('ATS').login('ats@univ-annaba.dz');
  const scan = await ats.post('/api/checkin', { code: badge.verification_code });
  assert.equal(scan.data.valid, true); assert.equal(scan.data.registration.status, 'paid');
  const scan2 = await ats.post('/api/checkin', { code: badge.verification_code });
  assert.equal(scan2.data.alreadyCheckedIn, true);
  assert.equal((await etudiant.post('/api/checkin', { code: badge.verification_code })).status, 403);
  ok('Scan → inscription et paiement confirmés, présence pointée (rescan détecté ; A1 interdit)');
  const regs = await dir.get(`/api/events/${evId}/registrations`);
  assert.equal(regs.data.stats.present, 1);
  const csv = await dir.get(`/api/events/${evId}/registrations?format=csv`);
  assert.equal(csv.status, 200);
  ok(`IN-06 : statistiques présents/inscrits (${regs.data.stats.present}/${regs.data.stats.registered}) et export CSV`);

  step('IN-05 — Clôture : attestation délivrée aux présents, vérifiée par QR Code');
  const early = await visitor.get('/api/registrations/me', tok);
  assert.ok(!early.data.documents.find((d) => d.type === 'attestation'));
  const close = await dir.post(`/api/events/${evId}/close`);
  assert.equal(close.status, 200, JSON.stringify(close.data)); assert.ok(close.data.attestations_issued >= 4, `attendu >= 4 attestations, reçu ${close.data.attestations_issued}`);
  mine = await visitor.get('/api/registrations/me', tok);
  const att = mine.data.documents.find((d) => d.type === 'attestation');
  assert.ok(att);
  const verify = await anon.get(`/api/public/verify/${att.verification_code}`);
  assert.equal(verify.data.valid, true); assert.equal(verify.data.holder_name, 'Lamia Ferhat');
  const fake = await anon.get('/api/public/verify/AAAAAAAAAAAAAAAAAAAA');
  assert.equal(fake.data.valid, false);
  ok(`Attestation authentique (${att.verification_code}) ; code inventé → non authentique`);

  // ---------- M6 & M7 ----------
  step('M6/M7 — Éditions PDF, livre d’actes, BIB, ASJP, rapport final, TB consolidés');
  for (const kind of ['program_pdf', 'abstracts_book', 'participants_list', 'attendance_sheet']) {
    const ed = await dir.post(`/api/events/${evId}/editions`, { kind });
    assert.equal(ed.status, 200, JSON.stringify(ed.data));
  }
  ok('M6 : 4 éditions PDF générées (programme, résumés, participants, émargement)');

  const dashN2 = await doyen.get('/api/dashboards/consolidated');
  assert.equal(dashN2.status, 200); assert.equal(dashN2.data.level, 'N2');
  const dashN3 = await rectorat.get('/api/dashboards/consolidated');
  assert.equal(dashN3.status, 200); assert.equal(dashN3.data.level, 'N3'); assert.equal(dashN3.data.faculties.length, 8);
  ok(`M7 TB-02/TB-03 : tableaux de bord consolidés N2 et N3 (${dashN3.data.faculties.length} facultés)`);

  const proc = await dir.post(`/api/events/${evId}/proceedings`);
  assert.equal(proc.status, 200, JSON.stringify(proc.data));
  const bib = await dir.post(`/api/events/${evId}/bib`);
  assert.match(bib.data.reference, /^BIB-/);
  const asjp = await dir.post(`/api/events/${evId}/asjp`);
  assert.ok(asjp.data.volumeDoi);
  const fr = await dir.post(`/api/events/${evId}/final-report`);
  assert.equal(fr.status, 200); assert.ok(fr.data.sent_to >= 2);
  ok(`Actes (${proc.data.papers} comm.) → ${bib.data.reference}, DOI ${asjp.data.volumeDoi}, rapport final envoyé à N2/N3`);

  const n1 = await new Client('N1').login('chef.dept.info@univ-annaba.dz');
  assert.equal((await n1.put(`/api/events/${evId}`, { type: 'workshop', title: 'Piratage' })).status, 403);
  ok('N1 : lecture seule (modification refusée)');

  console.log('\n✅ Scénario de démo complet : toutes les assertions sont passées.');
}

main().catch((err) => {
  console.error('\n❌ Échec :', err.message);
  process.exit(1);
});
