import test from 'node:test';
import assert from 'node:assert/strict';
import { checkEventComplete, countWords, EVENT_TYPES } from '../../lib/validation.js';
import { validationCircuit } from '../../lib/rbac.js';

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
