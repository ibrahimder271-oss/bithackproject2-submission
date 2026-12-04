import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeAssignments, weightedScore } from '../../lib/assignment.js';

const reviewers = [
  { userId: 1, email: 'a@ubma.dz', affiliation: 'Université Badji Mokhtar - Annaba' },
  { userId: 2, email: 'b@ubma.dz', affiliation: 'Universite Badji-Mokhtar Annaba' }, // même institution, graphie différente
  { userId: 3, email: 'c@lyon.fr', affiliation: 'Université Claude Bernard Lyon 1' },
  { userId: 4, email: 'd@tunis.tn', affiliation: 'Université de Tunis El Manar' },
];
const sub = (id, aff, submitterId = 100 + id, email = `x${id}@ex.dz`) => ({ id, submitterId, authors: [{ email, affiliation: aff }] });

test('CO-03 : aucun évaluateur de la même institution (normalisation accents/casse/ponctuation)', () => {
  const { assignments, shortfalls } = computeAssignments([sub(1, 'UNIVERSITÉ BADJI MOKHTAR — ANNABA')], reviewers, 2);
  assert.deepEqual(assignments.map((a) => a.reviewerId).sort(), [3, 4]);
  assert.equal(shortfalls.length, 0);
});

test('CO-03 : N configurable et charge équilibrée', () => {
  const subs = Array.from({ length: 8 }, (_, i) => sub(i + 1, 'USTHB - Alger'));
  const { assignments } = computeAssignments(subs, reviewers, 2);
  assert.equal(assignments.length, 16);
  const load = {};
  for (const a of assignments) load[a.reviewerId] = (load[a.reviewerId] || 0) + 1;
  assert.deepEqual(Object.values(load), [4, 4, 4, 4]);
  const { assignments: three } = computeAssignments([sub(1, 'USTHB')], reviewers, 3);
  assert.equal(three.length, 3);
});

test('CO-03 : un évaluateur auteur ou déposant est exclu', () => {
  const s = { id: 1, submitterId: 3, authors: [{ email: 'd@tunis.tn', affiliation: 'USTHB' }] };
  const { assignments, shortfalls } = computeAssignments([s], reviewers, 2);
  assert.deepEqual(assignments.map((a) => a.reviewerId).sort(), [1, 2]);
  assert.equal(shortfalls.length, 0);
});

test('CO-03 : manque d’évaluateurs éligibles signalé', () => {
  const { shortfalls } = computeAssignments([sub(1, 'Université Claude Bernard Lyon 1'), sub(2, 'Université de Tunis El Manar')], reviewers.slice(2), 2);
  assert.equal(shortfalls.length, 2);
});

test('CO-03 : les assignations existantes sont complétées, pas dupliquées', () => {
  const s = { ...sub(1, 'USTHB'), alreadyAssigned: [3] };
  const { assignments } = computeAssignments([s], reviewers, 2);
  assert.equal(assignments.length, 1);
  assert.notEqual(assignments[0].reviewerId, 3);
});

test('CO-05 : note globale pondérée', () => {
  const criteria = [{ id: 1, weight: 30 }, { id: 2, weight: 40 }, { id: 3, weight: 20 }, { id: 4, weight: 10 }];
  assert.equal(weightedScore([{ criterion_id: 1, score: 8 }, { criterion_id: 2, score: 6 }, { criterion_id: 3, score: 9 }, { criterion_id: 4, score: 10 }], criteria), 7.6);
  assert.throws(() => weightedScore([{ criterion_id: 1, score: 8 }], criteria));
});
