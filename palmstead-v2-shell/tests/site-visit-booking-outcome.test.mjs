import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRetryRejectedVisitBooking, isMatchingSavedVisit } from '../src/webnext/features/site-visits/lib/bookingOutcome.ts';

const draft = { name: 'Fictional staff client', site: 'Fictional site', visitDate: '2026-12-10' };
const saved = { ...draft, agentKey: 'fixture-owner', id: 'fictional-visit' };

test('a genuine pending request can be saved without declaring booking confirmed', () => {
  assert.equal(isMatchingSavedVisit({ ...saved, status: 'Pending' }, draft, 'fixture-owner', false), true);
});

test('no confirmation for empty/malformed response or a different record', () => {
  for (const row of [null, { ...saved, id: '' }, { ...saved, agentKey: 'someone else' }, { ...saved, site: 'Other site' },
    { ...saved, name: 'Other client' }, { ...saved, visitDate: '2026-12-15' }]) {
    assert.equal(isMatchingSavedVisit(row, draft, 'fixture-owner', false), false);
  }
});

test('exact existing and transactional new-lead links are verified before success', () => {
  const linkedDraft = { ...draft, leadId: 'original-lead' };
  assert.equal(isMatchingSavedVisit({ ...saved, leadId: 'other-lead' }, linkedDraft, 'fixture-owner', false), false);
  assert.equal(isMatchingSavedVisit({ ...saved, leadId: 'original-lead' }, linkedDraft, 'fixture-owner', false), true);
  assert.equal(isMatchingSavedVisit(saved, draft, 'fixture-owner', true), false);
  assert.equal(isMatchingSavedVisit({ ...saved, leadId: 'new-lead' }, draft, 'fixture-owner', true), true);
});

test('retry only known transactional or auth rejections, not missing outcomes', () => {
  for (const code of ['23514', '23505', '42501', 'P0001', 'PGRST301']) assert.equal(canRetryRejectedVisitBooking({ code }), true);
  for (const error of [null, new TypeError('Failed to fetch'), {}, { code: '' }, { code: '57014' }, { code: 'PGRST116' }, { code: '08006' }]) {
    assert.equal(canRetryRejectedVisitBooking(error), false);
  }
});
