import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visitCostStatus } from './visitCostStatus.ts';

test('zero-cost approval is not counted as awaiting approval', () => {
  assert.equal(visitCostStatus(true, undefined, { status: 'Finalized', approvedBy: 'manager', actualTotal: 0 }), 'approved-zero');
});
test('missing allocations on positive approved days are visible as exceptions', () => {
  assert.equal(visitCostStatus(true, undefined, { status: 'Finalized', approvedBy: 'manager', actualTotal: 100 }), 'allocation-missing');
});
test('provisional and unapproved costs are not treated as approved', () => {
  assert.equal(visitCostStatus(true, undefined, { status: 'Open', approvedBy: null, actualTotal: 100 }), 'awaiting-approval');
  assert.equal(visitCostStatus(true, undefined, undefined), 'awaiting-approval');
});
test('attendee allocation and nonattendance remain separate', () => {
  assert.equal(visitCostStatus(true, 0, undefined), 'allocated');
  assert.equal(visitCostStatus(false, undefined, undefined), 'not-applicable');
});
