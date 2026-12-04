import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.DB_USER = 'r6_app';
process.env.JWT_SECRET = 'x'.repeat(40);
process.env.FILE_URL_SECRET = 'y'.repeat(40);
process.env.PAYMENT_WEBHOOK_SECRET = 'z'.repeat(40);
process.env.CRON_SECRET = 'w'.repeat(40);
process.env.MOCK_API_KEY = 'k'.repeat(40);

const { signedUrl, verifySignedUrl } = await import('../../lib/storage.js');
const { toBlindSubmission, toAuthorReviews } = await import('../../lib/review.js');
const { cleanText, eventDraftSchema, signupSchema, registrationSchema, normalizeInstitution } = await import('../../lib/validation.js');

test('URL signée : valide, puis refusée si modifiée', () => {
  const url = new URL(signedUrl('sub', 42, 'anon'), 'http://x');
  const p = url.searchParams;
  assert.ok(verifySignedUrl('sub', 42, 'anon', p.get('exp'), p.get('sig')));
  assert.ok(!verifySignedUrl('sub', 42, 'orig', p.get('exp'), p.get('sig')), 'variante falsifiée');
  assert.ok(!verifySignedUrl('sub', 43, 'anon', p.get('exp'), p.get('sig')), 'id falsifié');
  assert.ok(!verifySignedUrl('sub', 42, 'anon', String(Number(p.get('exp')) + 10), p.get('sig')), 'expiration falsifiée');
  assert.ok(!verifySignedUrl('sub', 42, 'anon', '1000000000', p.get('sig')), 'expirée');
});

test('CO-04 : la vue évaluateur ne contient aucun champ identifiant', () => {
  const row = {
    assignment_id: 1, number: 'R6-1-2027-001', event_title: 'E', theme_title: 'T', title: 'Titre', abstract: 'A', keywords: 'k',
    current_version: 1, review_status: 'assigned', due_at: null,
    submitter_id: 9, authors: 'Karim Haddad', affiliation: 'USTHB', email: 'auteur@usthb.dz',
  };
  const blind = toBlindSubmission(row);
  const raw = JSON.stringify(blind);
  for (const leak of ['Haddad', 'USTHB', 'auteur@usthb.dz', 'submitter']) assert.ok(!raw.includes(leak), leak);
});

test('CO-07 : les évaluations vues par l’auteur sont anonymes et sans commentaire confidentiel', () => {
  const out = toAuthorReviews(
    [{ id: 1, status: 'completed', overall_score: 7, comment_to_authors: 'Bien', comment_confidential: 'SECRET', reviewer_id: 5, reviewer_name: 'Pr. X' },
      { id: 2, status: 'assigned', reviewer_id: 6 }],
    [{ assignment_id: 1, criterion_id: 1, score: 7 }],
    [{ id: 1, label: 'Originalité', weight: 1 }],
  );
  assert.equal(out.length, 1);
  const raw = JSON.stringify(out);
  for (const leak of ['SECRET', 'Pr. X', 'reviewer']) assert.ok(!raw.includes(leak), leak);
});

test('Entrées : balises HTML et caractères de contrôle supprimés', () => {
  assert.equal(cleanText('  <script>alert(1)</script>Titre\u0000 '), 'alert(1)Titre');
  const r = eventDraftSchema.parse({ type: 'workshop', title: '<img src=x onerror=alert(1)>Atelier IA' });
  assert.equal(r.title, 'Atelier IA');
  assert.equal(eventDraftSchema.safeParse({ type: 'workshop', title: 'Atelier', role: 'admin' }).success, false, 'clé inconnue rejetée');
  assert.equal(eventDraftSchema.safeParse({ type: 'hack', title: 'Atelier' }).success, false);
});

test('Mot de passe : politique de robustesse', () => {
  const base = { full_name: 'Test User', email: 't@ex.dz', institution: 'Univ' };
  assert.equal(signupSchema.safeParse({ ...base, password: 'password' }).success, false);
  assert.equal(signupSchema.safeParse({ ...base, password: 'Abcdefgh12!' }).success, true);
});

test('Inscription : catégorie stricte et e-mail normalisé', () => {
  assert.equal(registrationSchema.safeParse({ category: 'vip', full_name: 'Abc Def', email: 'a@b.dz', institution: 'U1' }).success, false);
  assert.equal(registrationSchema.parse({ category: 'student', full_name: 'Abc Def', email: ' A@B.DZ ', institution: 'U1' }).email, 'a@b.dz');
  assert.equal(normalizeInstitution("Université d'Alger — USTHB"), normalizeInstitution('universite alger usthb'));
});
