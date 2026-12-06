import assert from 'node:assert/strict';
import test from 'node:test';
import {
  engagementKey, isWorkspaceEnabled, matchesApprovedLedger, readCompleteRows, readForLeadIds, summarizeRegisterBalances, workspaceMatchesLead,
} from '../src/webnext/shared/lib/scopedEngagementRead.ts';

const a = { key: 'staff-a', role: 'agent' };
const b = { key: 'staff-b', role: 'agent' };
const manager = { key: 'manager', role: 'manager' };
const owners = [a.key, b.key, 'company'];

test('staff/company pools remain separate while the management master combines them', () => {
  assert.deepEqual(owners.filter((owner) => workspaceMatchesLead('staff', a, owner)), [a.key]);
  assert.deepEqual(owners.filter((owner) => workspaceMatchesLead('staff', b, owner)), [b.key]);
  assert.deepEqual(owners.filter((owner) => workspaceMatchesLead('company', a, owner)), ['company']);
  assert.deepEqual(owners.filter((owner) => workspaceMatchesLead('master', manager, owner)), owners);
  assert.equal(isWorkspaceEnabled('master', a), false);
  assert.equal(isWorkspaceEnabled('staff', { key: 'company', role: 'agent' }), false);
});

test('query keys segregate identity, role, exact lead IDs and workspace', () => {
  const aKey = engagementKey('payments', 'staff', a, ['same-id']);
  assert.notDeepEqual(aKey, engagementKey('payments', 'company', a, ['same-id']));
  assert.notDeepEqual(aKey, engagementKey('payments', 'staff', b, ['same-id']));
  assert.notDeepEqual(aKey, engagementKey('payments', 'staff', { ...a, role: 'manager' }, ['same-id']));
  assert.notDeepEqual(aKey, engagementKey('payments', 'staff', a, ['different-id']));
  assert.notDeepEqual(engagementKey('payments', 'staff', a, []), engagementKey('payments', 'staff', a));
});

test('empty leads never trigger a data request; batches only use exact unique IDs', async () => {
  assert.deepEqual(await readForLeadIds([], () => assert.fail('unexpected read')), []);
  const ids = Array.from({ length: 155 }, (_, i) => String(i).padStart(3, '0'));
  const batches = [];
  const result = await readForLeadIds([...ids, ...ids.slice(0, 15)], async (chunk) => {
    batches.push(chunk);
    return chunk;
  });
  assert.deepEqual(batches.map((batch) => batch.length), [75, 75, 5]);
  assert.deepEqual(result, ids);
  await assert.rejects(readForLeadIds(ids, async (chunk) => {
    if (chunk[0] !== ids[0]) throw new Error('interrupted');
    return chunk;
  }), /interrupted/);
});

test('pagination walks past capped responses and refuses changing totals, duplicate IDs, or foreign linked rows', async () => {
  const rows = Array.from({ length: 1007 }, (_, i) => ({ id: String(i), lead: 'alpha' }));
  const page = async (offset, limit) => ({ rows: rows.slice(offset, offset + Math.min(limit, 73)), total: rows.length });
  assert.deepEqual(await readCompleteRows(page, (row) => row.lead === 'alpha'), rows);
  await assert.rejects(readCompleteRows(async (offset) => ({
    rows: offset ? [] : rows.slice(0, 1), total: rows.length,
  }), () => true), /completely/);
  await assert.rejects(readCompleteRows(async (offset) => ({
    rows: rows.slice(0, 1), total: offset ? 1 : 2,
  }), () => true), /completely/);
  await assert.rejects(readCompleteRows(async () => ({ rows: rows.slice(0, 1), total: 2 }), () => true), /verified/);
  await assert.rejects(readCompleteRows(async () => ({ rows: [{ id: 'x', lead: 'beta' }], total: 1 }), (row) => row.lead === 'alpha'), /verified/);
  await assert.rejects(readCompleteRows(async () => ({ rows: [], total: null }), () => true), /completely/);
});

test('visible payment ledger must match every lead paid balance, not merely a pooled grand total', () => {
  const leads = [{ id: 'a', amtPaid: 0.30 }, { id: 'b', amtPaid: 7.51 }];
  assert.equal(matchesApprovedLedger(leads, [
    { leadId: 'a', amount: 0.1 }, { leadId: 'a', amount: 0.2 }, { leadId: 'b', amount: 7.51 },
  ]), true);
  assert.equal(matchesApprovedLedger(leads, [{ leadId: 'a', amount: 0.31 }, { leadId: 'b', amount: 7.50 }]), false);
  assert.equal(matchesApprovedLedger(leads, []), false);
  assert.equal(matchesApprovedLedger([{ id: 'a', amtPaid: 0 }], []), true);
  assert.equal(matchesApprovedLedger([{ id: 'a', amtPaid: 0 }], [{ leadId: 'b', amount: 0 }]), false);
});

test('overpayment on one lead cannot hide outstanding money on another', () => {
  assert.deepEqual(summarizeRegisterBalances([
    { grandTotal: 10, amtPaid: 11.21 },
    { grandTotal: 10.01, amtPaid: 9 },
    { grandTotal: 2, amtPaid: 1.99 },
  ]), { pipelineValue: 22.01, collected: 22.20, outstanding: 1.02 });
});
