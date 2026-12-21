import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canRetryRejectedVisitBooking, isCompanyVisitSlotConflict, isMatchingSavedVisit, recordedClientPool } from '../src/webnext/features/site-visits/lib/bookingOutcome.ts';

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


test('the exact lead controls client attribution independent of the staff recorder', () => {
  assert.equal(recordedClientPool('company', 'personal'), 'company');
  assert.equal(recordedClientPool('fixture-other-agent', 'company'), 'personal');
  assert.equal(recordedClientPool(undefined, 'company'), 'company');
  assert.equal(recordedClientPool(undefined, 'unlinked'), 'unlinked');
  assert.equal(recordedClientPool(undefined, null), null);
});

test('saved pool and selected lead must match before a checkmark or notification', () => {
  const company = { ...draft, clientPool: 'company', leadId: 'company-lead' };
  const companySaved = { ...saved, clientPool: 'company', leadId: 'company-lead' };
  assert.equal(isMatchingSavedVisit(companySaved, company, 'fixture-owner', false), true);
  assert.equal(isMatchingSavedVisit({ ...companySaved, clientPool: 'personal' }, company, 'fixture-owner', false), false);
  assert.equal(isMatchingSavedVisit({ ...companySaved, clientPool: undefined }, company, 'fixture-owner', false), false);
  assert.equal(isMatchingSavedVisit(companySaved, { ...draft, clientPool: 'company' }, 'fixture-owner', false), false);
  assert.equal(isMatchingSavedVisit({ ...saved, clientPool: 'company' }, { ...draft, clientPool: 'company' }, 'fixture-owner', false), true);
});


test('only the exact Company Lead slot conflict gets the booking-specific message', () => {
  const constraint = 'site_visits_company_lead_exact_slot_uidx';
  assert.equal(isCompanyVisitSlotConflict({code:'23505',constraint}),true);
  assert.equal(isCompanyVisitSlotConflict({code:'23505',message:`duplicate key value violates unique constraint "${constraint}"`}),true);
  assert.equal(isCompanyVisitSlotConflict({code:'23505',message:'duplicate key value violates unique constraint "unrelated"'}),false);
  assert.equal(isCompanyVisitSlotConflict({code:'23514',constraint}),false);
  assert.equal(isCompanyVisitSlotConflict(null),false);
});

test('new plot preferences confirm exactly without weakening legacy visit checks', () => {
  const input = { name: 'Fictional Visitor', site: 'Nova Royal Enclave', visitDate: '2099-12-25', clientPool: 'unlinked', plot: '2 plots · 100 × 100 ft' };
  const saved = { ...input, id: 'visit', agentKey: 'fictional' };
  assert.equal(isMatchingSavedVisit(saved, input, 'fictional', false), true);
  assert.equal(isMatchingSavedVisit({ ...saved, plot: '1 plot · 100 × 100 ft' }, input, 'fictional', false), false);
  assert.equal(isMatchingSavedVisit({ ...saved, plot: '2 plots · 70 × 70 ft' }, input, 'fictional', false), false);
  assert.equal(isMatchingSavedVisit({ ...saved, plot: null }, input, 'fictional', false), false);
  assert.equal(isMatchingSavedVisit(saved, { ...input, plot: 'Full Plot' }, 'fictional', false), true);
});
