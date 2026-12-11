import assert from 'node:assert/strict';
import test from 'node:test';
import { readReceiptApprovalHistory, receiptBalanceSnapshot } from '../src/webnext/features/payments/lib/receiptApprovalSnapshot.ts';

const approval = {
  id: 'receipt-payment', leadId: 'fixture-lead', approvalSnapshotIsLegacy: false,
  paidAfterApproval: 300, balanceAfterApproval: 700, contractTotalAtApproval: 1000,
};
const stored = [
  { id: 'earlier-payment', amount: 299.99, payment_date: '2026-12-11', receipt_number: 'RCT-000021' },
  { id: approval.id, amount: 0.01, payment_date: '2026-12-11', receipt_number: null },
];

function fixture(payments) {
  return {
    from(table) {
      assert.equal(table, 'finance_receipt_approval_history');
      return this;
    },
    select(columns) { assert.equal(columns, 'payments'); return this; },
    eq(column, value) {
      assert.equal(column, 'payment_id');
      assert.equal(value, approval.id);
      return this;
    },
    async maybeSingle() { return { data: payments == null ? null : { payments }, error: null }; },
  };
}

test('receipt history uses the approval snapshot, with the issued number only on the current row', async () => {
  const rows = await readReceiptApprovalHistory(fixture(stored), approval, 'RCT-000022');
  assert.deepEqual(rows.map(row => [row.id, row.receiptNumber, row.date]), [
    ['earlier-payment', 'RCT-000021', '2026-12-11'],
    [approval.id, 'RCT-000022', '2026-12-11'],
  ]);
  assert.deepEqual(receiptBalanceSnapshot(approval), { paidAsOf: 300, balanceAsOf: 700, contractTotalAsOf: 1000 });
});

test('missing, incomplete or legacy history does not fall back to the current ledger', async () => {
  assert.equal(await readReceiptApprovalHistory(fixture(null), approval, 'RCT-000022'), null);
  assert.equal(await readReceiptApprovalHistory(fixture(stored.slice(1)), approval, 'RCT-000022'), null);
  assert.equal(await readReceiptApprovalHistory(fixture([stored[0], stored[0], stored[1]]), approval, 'RCT-000022'), null);
  const legacy = { ...approval, approvalSnapshotIsLegacy: true };
  assert.equal(await readReceiptApprovalHistory({}, legacy, 'RCT-000022'), null);
  assert.deepEqual(receiptBalanceSnapshot(legacy), { paidAsOf: null, balanceAsOf: null, contractTotalAsOf: null });
});
