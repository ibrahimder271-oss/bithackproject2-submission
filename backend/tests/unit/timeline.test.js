import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closureTimeline } from '../../lib/timeline.js';

test('W4 : timeline de clôture suit les 5 étapes dans l’ordre', () => {
  const evPending = { status: 'validated', closed_at: null, proceedings_doc_id: null, bib_reference: null, asjp_doi: null, final_report_doc_id: null };
  const t1 = closureTimeline(evPending, [], { accepted: 3, final_versions: 1 });
  assert.equal(t1.length, 5);
  assert.equal(t1[0].state, 'current');
  assert.equal(t1[1].state, 'upcoming');

  const log = [
    { action: 'event.closed', created_at: '2026-12-01 10:00:00' },
    { action: 'submission.final', created_at: '2026-12-01 11:00:00' },
    { action: 'event.proceedings_generated', created_at: '2026-12-01 12:00:00' },
    { action: 'event.bib_archived', created_at: '2026-12-01 13:00:00' },
    { action: 'event.asjp_indexed', created_at: '2026-12-01 14:00:00' },
    { action: 'event.final_report', created_at: '2026-12-01 15:00:00' },
  ];
  const evDone = {
    status: 'closed',
    closed_at: '2026-12-01 10:00:00',
    proceedings_doc_id: 9,
    bib_reference: 'BIB-2026-1',
    asjp_doi: '10.0000/asjp',
    final_report_doc_id: 10,
  };
  const t2 = closureTimeline(evDone, log, { accepted: 3, final_versions: 3 });
  assert.ok(t2.every((step) => step.state === 'done' && step.at));
});
