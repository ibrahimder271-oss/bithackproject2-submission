import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEventComplete, checkEventDatesOrder, collaborationSchema, countWords, EVENT_TYPES, eventDraftSchema, registrationSchema, submissionSchema } from '../../lib/validation.js';
import { validationCircuit } from '../../lib/rbac.js';
import { computeRecommendedAssignments } from '../../lib/assignment.js';

function dateOffset(days) {
  return new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);
}

test('countWords compte correctement les mots multi-langues', () => {
  assert.equal(countWords(''), 0);
  assert.equal(countWords('Un deux   trois\nquatre'), 4);
  assert.equal(countWords('المؤتمر الوطني للذكاء الاصطناعي'), 4);
  assert.equal(EVENT_TYPES.length, 10);
});

test('validationCircuit applique RG-02 selon portée et entité', () => {
  assert.deepEqual(validationCircuit('local', 'department'), ['N1_N4', 'N2']);
  assert.deepEqual(validationCircuit('national', 'lab'), ['N1_N4', 'N2', 'N3']);
  assert.deepEqual(validationCircuit('local', 'faculty'), ['N2']);
  assert.deepEqual(validationCircuit('international', 'faculty'), ['N2', 'N3']);
  assert.deepEqual(validationCircuit('international', 'university'), ['N3']);
});

test('checkEventComplete applique le délai minimal RG-14', () => {
  const baseEv = {
    type: 'conf_int',
    objectives: 'Objectifs scientifiques détaillés sur au moins vingt caractères.',
    entity_id: 2,
    start_date: dateOffset(40),
    end_date: dateOffset(42),
    location: 'UBMA Annaba',
    estimated_budget: 100000,
    cfp_open_date: `${dateOffset(1)}T09:00:00`,
    cfp_deadline: `${dateOffset(15)}T23:59:00`,
    review_deadline: `${dateOffset(30)}T23:59:00`,
  };
  const meta = {
    themes: [{ title: 'IA' }],
    fees: [{ category: 'presenter' }, { category: 'listener' }, { category: 'student' }],
    criteria: [{ label: 'Originalité', weight: 1 }],
  };

  const tooShort = checkEventComplete(baseEv, meta, { minLeadDays: 90 });
  assert.ok(tooShort.some((e) => e.field === 'start_date' && /RG-14/.test(e.message)));

  const ok = checkEventComplete({ ...baseEv, start_date: dateOffset(100), end_date: dateOffset(102) }, meta, { minLeadDays: 90 });
  assert.equal(ok.length, 0);
});

test('checkEventDatesOrder vérifie la cohérence des dates lors de modifications', () => {
  const bad = checkEventDatesOrder({
    start_date: '2027-03-10',
    end_date: '2027-03-08',
    cfp_open_date: '2027-01-10T09:00:00',
    cfp_deadline: '2027-01-05T09:00:00',
    review_deadline: '2027-01-20T09:00:00',
  });
  assert.equal(bad.length, 2);

  const good = checkEventDatesOrder({
    start_date: '2027-03-10',
    end_date: '2027-03-12',
    cfp_open_date: '2027-01-10T09:00:00',
    cfp_deadline: '2027-02-01T23:59:00',
    review_deadline: '2027-02-20T23:59:00',
  });
  assert.equal(good.length, 0);
});

test('submissionSchema et registrationSchema valident RG-05, RG-12 et RG-16', () => {
  const over300 = Array.from({ length: 305 }, (_, i) => `mot${i}`).join(' ');
  const tooLongSub = submissionSchema.safeParse({
    title: 'Titre valide de soumission',
    abstract: over300,
    keywords: 'ia, data',
    language: 'fr',
    preferred_format: 'oral',
    theme_id: 1,
    authors: [{ full_name: 'Dr. Test', email: 'a@univ.dz', affiliation: 'UBMA', is_corresponding: true }],
  });
  assert.equal(tooLongSub.success, false);

  const reg = registrationSchema.safeParse({
    category: 'listener',
    attendance_mode: 'online',
    full_name: 'Dr. Amina Benali',
    email: 'organisateur@univ-annaba.dz',
    institution: 'Université Badji Mokhtar - Annaba',
    phone: null,
    consent: true,
  });
  assert.equal(reg.success, true);
  assert.equal(reg.data.attendance_mode, 'online');
  assert.equal(reg.data.consent, true);
});

test('computeRecommendedAssignments recommande les enseignants IA pour un séminaire IA (sans COI)', () => {
  const subs = [{
    id: 1,
    submitterId: 99,
    title: 'Réseaux de neurones et NLP pour l’arabe',
    keywords: 'intelligence artificielle, deep learning, nlp',
    abstract: 'Modèle d’apprentissage profond.',
    theme: 'IA appliquée',
    authors: [{ email: 'auteur@usthb.dz', affiliation: 'USTHB Alger' }],
    alreadyAssigned: [],
  }];
  const reviewers = [
    { userId: 10, name: 'Prof Sec 1', email: 's1@univ-annaba.dz', affiliation: 'UBMA Annaba', specialty: 'Cybersécurité, Cryptographie', load: 0 },
    { userId: 11, name: 'Prof IA 1', email: 'ia1@univ-annaba.dz', affiliation: 'UBMA Annaba', specialty: 'Intelligence Artificielle, Deep Learning', load: 0 },
    { userId: 12, name: 'Prof Sec 2', email: 's2@univ-constantine.dz', affiliation: 'Constantine 2', specialty: 'Sécurité réseaux, Cloud Security', load: 0 },
    { userId: 13, name: 'Prof IA 2', email: 'ia2@univ-lyon1.fr', affiliation: 'Lyon 1', specialty: 'NLP, Machine Learning, Intelligence Artificielle', load: 0 },
  ];
  const { assignments } = computeRecommendedAssignments(subs, reviewers, 2, 'Séminaire National IA');
  const picked = assignments.map((a) => a.reviewerId).sort((a, b) => a - b);
  assert.deepEqual(picked, [11, 13]);
});

test('eventDraftSchema supporte le type personnalisé « autre » et les collaborations', () => {
  const customEv = eventDraftSchema.safeParse({
    type: 'autre',
    custom_type: 'Olympiades nationales étudiantes',
    scope: 'national',
    is_competition: true,
    partner_universities: 'USTHB, Constantine 2',
    title: 'Grand Challenge IA Étudiant',
  });
  assert.equal(customEv.success, true);
  assert.equal(customEv.data.custom_type, 'Olympiades nationales étudiantes');

  const badType = eventDraftSchema.safeParse({ type: 'inconnu_hors_liste', title: 'Test' });
  assert.equal(badType.success, false);

  const collab = collaborationSchema.safeParse({
    kind: 'student_competition',
    title: 'Hackathon Inter-Universitaire',
    organization_name: 'Université de Constantine 2',
    organization_type: 'university',
    contact_name: 'Pr. Amine',
    contact_email: 'amine@univ-constantine2.dz',
    description: 'Co-organisation d’une compétition nationale ouverte aux étudiants de licence et master.',
  });
  assert.equal(collab.success, true);
});
