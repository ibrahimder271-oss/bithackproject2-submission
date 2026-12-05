import test from 'node:test';
import assert from 'node:assert/strict';
import { generateBatchExecutiveSummary, scoreParticipantRequest, draftEventValidationBrief } from '../../lib/ai.js';
import { collaboratorSchema, participantRequestSchema, batchCreateSchema, payInitSchema } from '../../lib/validation.js';
import { requestRequiresDeanDirector } from '../../lib/requests.js';

test('Demandes administratives simples → traitement direct ; financières/quota → Doyen + Directeur', () => {
  assert.equal(requestRequiresDeanDirector('certificate_rectification'), false);
  assert.equal(requestRequiresDeanDirector('fee_waiver'), true);
  assert.equal(requestRequiresDeanDirector('accommodation_grant'), true);
  assert.equal(requestRequiresDeanDirector('travel_grant'), true);
  assert.equal(requestRequiresDeanDirector('quota_extension'), true);
});

test('IA triage : recommande traitement direct sur rectification et lot N2/N3 pour présentateur doctorant', () => {
  const direct = scoreParticipantRequest({
    request_type: 'certificate_rectification',
    subject: 'Correction nom sur attestation',
    details: 'Orthographe du prénom à corriger avant impression.',
    participant_category: 'listener',
    requested_amount: 0,
    requires_dean_director: 0,
    requester_email: 'p@exemple.dz',
  });
  assert.equal(direct.ai_recommendation, 'approve');
  assert.ok(direct.priority_score >= 70);

  const scholar = scoreParticipantRequest(
    {
      request_type: 'fee_waiver',
      subject: 'Exonération doctorant communication acceptée',
      details: 'Doctorant hors wilaya sans financement de laboratoire avec présentation orale acceptée.',
      participant_category: 'presenter',
      requested_amount: 1500,
      requires_dean_director: 1,
      requester_email: 'doc@univ.dz',
    },
    {
      presenterEmails: new Set(['doc@univ.dz']),
      acceptedAuthorEmails: new Set(['doc@univ.dz']),
      remainingBudget: 500000,
    },
  );
  assert.equal(scholar.ai_recommendation, 'escalate_batch');
  assert.ok(scholar.priority_score >= 75);
});

test('IA triage : détecte les doublons abusifs et recommande le rejet', () => {
  const dup = scoreParticipantRequest(
    {
      request_type: 'travel_grant',
      subject: 'Frais de mission',
      details: 'Demande répétée plusieurs fois.',
      participant_category: 'listener',
      requested_amount: 10000,
      requires_dean_director: 1,
      requester_email: 'dup@exemple.dz',
    },
    { duplicateCount: 3 },
  );
  assert.equal(dup.ai_recommendation, 'reject');
});

test('Synthèse exécutive IA de lot haute volumétrie et brouillon N2/N3', () => {
  const summary = generateBatchExecutiveSummary(
    { allocated_budget: 1000000 },
    [
      { request_type: 'fee_waiver', institution: 'UBMA', requested_amount: 1500, priority_score: 85 },
      { request_type: 'travel_grant', institution: 'USTHB', requested_amount: 4500, priority_score: 80 },
    ],
  );
  assert.match(summary, /2 demande\(s\)/);
  assert.match(summary, /2 établissement\(s\)/);
  assert.match(summary, /6 000,00 DZD|6 000,00 DZD/);

  const brief = draftEventValidationBrief({ title: 'CNIA 2027', entity_name: 'UBMA', objectives: 'Ok', room_code: 'AMPHI-A', estimated_budget: 200000 }, { submissions: 12, registrations: 30 });
  assert.equal(brief.readiness_score, 92);
  assert.ok(brief.suggested_n2_opinion.includes('CNIA 2027'));
});

test('Validation Zod stricte des collaborateurs, demandes participants et lots', () => {
  const col = collaboratorSchema.parse({ email: 'User@Univ-Annaba.DZ', collab_role: 'request_coordinator' });
  assert.equal(col.email, 'user@univ-annaba.dz');
  assert.throws(() => collaboratorSchema.parse({ email: 'a@b.dz', collab_role: 'hacker' }));

  const req = participantRequestSchema.parse({
    request_type: 'fee_waiver',
    subject: 'Bourse doctorant',
    details: 'Justification académique détaillée pour exonération.',
    requested_amount: 1500,
  });
  assert.equal(req.requested_amount, 1500);

  const batch = batchCreateSchema.parse({ title: 'Lot 1', auto_select_ai: true });
  assert.equal(batch.submit_to_dean, true);

  const payBundle = payInitSchema.parse({ gateway: 'CIB', target_registration_ids: [1, 2] });
  assert.deepEqual(payBundle.target_registration_ids, [1, 2]);
});
