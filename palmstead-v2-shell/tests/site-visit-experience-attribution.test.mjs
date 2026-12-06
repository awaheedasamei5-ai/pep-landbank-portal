import assert from 'node:assert/strict';
import test from 'node:test';

import { buildSvePerformanceRows, performanceLeadIds, reportChargeGroup, scopedPerformanceVisits } from '../src/webnext/features/sve-management/lib/svePerformanceCohorts.ts';

const manager = { key: 'qa-manager', role: 'manager', name: 'Manager' };
const staffA = { key: 'qa-staff-a', role: 'agent', name: 'Fictional Staff A' };
const staffB = { key: 'qa-staff-b', role: 'agent', name: 'Fictional Staff B' };
const directory = [staffA, staffB];
const visit = (id, clientPool, leadId, overrides = {}) => ({
  id, agentKey: staffA.key, name: `Fictional ${id}`, contact: '', visitDate: '2026-12-06',
  createdAt: '2026-12-05T07:00:00Z', site: 'Fictional site', plot: null, attended: true,
  deletedAt: null, clientPool, leadId, ...overrides,
});
const lead = (id, agent, amtPaid) => ({ id, agent, amtPaid, grandTotal: 100, date: '2026-12-02', stage: '3' });
const allocation = (id, charge_pool, charge_agent_key, amount) => ({ visit_id: id, charge_pool, charge_agent_key, amount });
const decision = (actualTotal, approvedBy = manager.key) => ({ visitDate: '2026-12-06', decision: { status: 'Finalized', approvedBy, actualTotal } });

const visits = [
  visit('personal-first', 'personal', 'p'),
  visit('personal-repeat', 'personal', 'p', { attended: false }),
  visit('company', 'company', 'c'),
  visit('company-standalone', 'company', null),
  visit('unlinked', 'unlinked', null),
  visit('unknown', 'unknown', 'legacy'),
  visit('absent-pool', undefined, 'old'),
  visit('other-staff', 'personal', 'b', { agentKey: staffB.key }),
  visit('cancelled', 'personal', 'p', { deletedAt: '2026-12-06T10:00:00Z' }),
];
const leads = [lead('p', staffA.key, 100), lead('c', 'company', 100), lead('b', staffB.key, 25),
  lead('legacy', staffA.key, 90), lead('old', staffA.key, 35)];
const allocations = [
  allocation('personal-first', 'personal', staffA.key, 15), allocation('company', 'company', null, 20),
  allocation('company-standalone', 'company', null, 5), allocation('unlinked', 'unlinked', null, 6),
  allocation('unknown', 'unknown', null, 9), allocation('absent-pool', 'unknown', null, 2),
  allocation('other-staff', 'personal', staffB.key, 41), allocation('personal-repeat', 'personal', staffA.key, 800),
  allocation('cancelled', 'personal', staffA.key, 201),
];

test('staff only reads and counts their personal visits; booking the company visit does not add costs or sale credit', () => {
  const staffVisits = scopedPerformanceVisits(visits, staffA);
  assert.deepEqual(staffVisits.map((entry) => entry.id), ['personal-first', 'personal-repeat']);
  assert.deepEqual(performanceLeadIds(staffVisits), ['p']);
  const [own, ...others] = buildSvePerformanceRows(visits, staffA, directory, leads, allocations, []);
  assert.deepEqual(others, []);
  assert.equal(own.cohortKey, `personal:${staffA.key}`);
  assert.equal(own.visitorsBrought, 2);
  assert.equal(own.attended, 1);
  assert.equal(own.noShow, 1);
  assert.equal(own.matchedLeads, 1, 'repeat visits dedupe exact lead IDs');
  assert.equal(own.converted, 1);
  assert.equal(own.paidValue, 100);
  assert.equal(own.attributedCost, 15, 'no cost comes from the no-show or canceled booking');
  assert.ok(!JSON.stringify(own).includes('Fictional company'));
});

test('management allocations preserve overall approved spending but split personal, company and unresolved visits', () => {
  const rows = buildSvePerformanceRows(visits, manager, directory, leads, allocations, []);
  const grouped = Object.fromEntries(rows.map((row) => [row.cohortKey, row]));
  assert.equal(rows.reduce((sum, row) => sum + row.visitorsBrought, 0), 8);
  assert.equal(rows.reduce((sum, row) => sum + row.attributedCost, 0), 98);
  assert.equal(grouped.company.visitorsBrought, 2);
  assert.equal(grouped.company.agentName, 'Company Leads');
  assert.equal(grouped.company.attributedCost, 25);
  assert.equal(grouped.company.matchedLeads, 1);
  assert.equal(grouped.unknown.attributedCost, 11);
  assert.equal(grouped.unknown.matchedLeads, 0, 'never infer lead credit from a legacy missing pool');
  assert.equal(grouped.unlinked.attributedCost, 6);
  assert.equal(grouped[`personal:${staffA.key}`].attributedCost, 15);
  assert.equal(grouped[`personal:${staffB.key}`].attributedCost, 41);
});

test('mismatched charge pool, charge key and commercial lead owner fail closed', () => {
  const testVisits = [
    visit('key-mismatch', 'personal', 'p'), visit('pool-mismatch', 'personal', 'c'),
    visit('company-mismatch', 'company', 'p'), visit('unreadable-pool', undefined, 'p'),
  ];
  const invalid = [
    allocation('key-mismatch', 'personal', staffB.key, 150),
    allocation('pool-mismatch', 'company', null, 220),
    allocation('company-mismatch', 'company', staffA.key, 221),
    allocation('unreadable-pool', 'personal', staffA.key, 250),
  ];
  const grouped = Object.fromEntries(buildSvePerformanceRows(testVisits, manager, directory, leads, invalid, [decision(900)])
    .map((row) => [row.cohortKey, row]));
  const own = grouped[`personal:${staffA.key}`];
  assert.equal(own.attributedCost, null);
  assert.equal(own.allocationMissing, 2);
  assert.equal(own.paidValue, 100);
  assert.equal(grouped.company.matchedLeads, 0);
  assert.equal(grouped.company.allocationMissing, 1);
  assert.equal(grouped.unknown.matchedLeads, 0);
  assert.equal(grouped.unknown.allocationMissing, 1);
});

test('latest verified zero amount is distinguished from a missing approval; it cannot hide a mismatched provider allocation', () => {
  const attendance = [visit('zero', 'personal', null)];
  const [pending] = buildSvePerformanceRows(attendance, staffA, [], [], [], []);
  assert.equal(pending.awaitingCostApproval, 1);
  assert.equal(pending.attributedCost, null);
  const [zero] = buildSvePerformanceRows(attendance, staffA, [], [], [], [decision(0), decision(60)]);
  assert.equal(zero.approvedZeroCost, 1);
  assert.equal(zero.attributedCost, 0);
  const [mismatch] = buildSvePerformanceRows(attendance, staffA, [], [], [allocation('zero', 'unknown', null, 5)], [decision(0)]);
  assert.equal(mismatch.allocationMissing, 1);
  assert.equal(mismatch.attributedCost, null);
});

test('daily report ledger groups by verified client ownership, not the staff recorder', () => {
  const recorder = 'Fictional recorder name';
  assert.deepEqual(reportChargeGroup(visit('company', 'company', 'c'), recorder, allocation('company', 'company', null, 31)), { key: 'company', label: 'Company Leads' });
  assert.deepEqual(reportChargeGroup(visit('personal', 'personal', 'p'), recorder, allocation('personal', 'personal', staffA.key, 15)), { key: `personal:${staffA.key}`, label: recorder });
  assert.deepEqual(reportChargeGroup(visit('company', 'company', 'c'), recorder, allocation('company', 'personal', staffA.key, 31)), { key: 'unknown', label: 'Ownership unverified' });
  assert.deepEqual(reportChargeGroup(visit('sparse', undefined, 'legacy'), recorder), { key: 'unknown', label: 'Ownership unverified' });
});
