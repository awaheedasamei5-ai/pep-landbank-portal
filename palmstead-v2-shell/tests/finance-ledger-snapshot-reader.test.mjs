import assert from 'node:assert/strict';
import test from 'node:test';
import { readFinanceLedgerSnapshot } from '../src/app/(main)/dashboard/finance/_components/finance-ledger-snapshot.ts';

const range = { start: '2026-12-01', end: '2026-12-31' };
const payment = {
  id: '04680d1e-0000-4000-8000-000000000001', leadName: 'Fiction only', agentKey: 'fixture-agent',
  paymentDate: '2026-12-06', amount: '700.00', paymentMethod: null, status: 'approved',
};
const expense = {
  id: '04680d1e-0000-4000-8000-000000000002', category: 'Fiction only', ownerKey: 'fixture-agent',
  expenseDate: '2026-12-06', amount: 125, paymentMethod: null, status: 'approved', loggedByName: null,
};
const envelope = (over = {}) => ({
  format: 1, kind: 'payments', scope: 'mine', ownerKey: 'fixture-agent',
  from: range.start, to: range.end, rowCount: 1, rows: [payment], ...over,
});
const mock = (data, error = null) => {
  const calls = [];
  return { calls, sb: { rpc(name, body) {
    calls.push({ name, body });
    return { abortSignal: async () => ({ data, error }) };
  } } };
};
const signal = () => new AbortController().signal;

test('requests one bounded ledger snapshot and never passes a caller-supplied owner', async () => {
  const { sb, calls } = mock(envelope());
  const rows = await readFinanceLedgerSnapshot(sb, 'payments', range, 'fixture-agent', signal());
  assert.deepEqual(calls, [{name:'finance_ledger_snapshot_v1',body:{p_kind:'payments',p_from:range.start,p_to:range.end,p_scope:'mine'}}]);
  assert.deepEqual(rows, [{leadName:'Fiction only',agentKey:'fixture-agent',amount:700,paymentMethod:null,status:'approved',paymentDate:payment.paymentDate}]);
});

test('refuses mismatched scope, dates, missing rows, duplicates or a foreign owner', async () => {
  for (const body of [
    envelope({ ownerKey: 'foreign' }),
    envelope({ from: '2026-01-01' }),
    envelope({ rowCount: 2 }),
    envelope({ rows: [payment,payment],rowCount:2 }),
    envelope({ rows: [{...payment,agentKey:'foreign'}] }),
    envelope({ rows: [{...payment,amount:'NaN'}] }),
    envelope({ rows: [{...payment,paymentDate:'2026-11-30'}] }),
  ]) {
    const {sb}=mock(body);
    await assert.rejects(readFinanceLedgerSnapshot(sb,'payments',range,'fixture-agent',signal()),/could not be verified/);
  }
});

test('verifies identity on expenses but keeps private owner keys out of the display model', async () => {
  const scoped=envelope({kind:'expenses',rows:[expense]});
  const {sb}=mock(scoped);
  const [row]=await readFinanceLedgerSnapshot(sb,'expenses',range,'fixture-agent',signal());
  assert.equal(row.amount,125);
  assert.equal(row.paymentMethod,'—');
  assert.equal(row.ownerKey,undefined);
  await assert.rejects(readFinanceLedgerSnapshot(mock({...scoped,rows:[{...expense,ownerKey:'another'}]}).sb,
    'expenses',range,'fixture-agent',signal()),/could not be verified/);
});

test('oversized or unavailable snapshots fail closed without falling back to paged totals', async () => {
  for (const code of ['54000','PGRST202']){
    const {sb,calls}=mock(null,{code});
    await assert.rejects(readFinanceLedgerSnapshot(sb,'payments',range,undefined,signal()),
      code==='54000'?/shorter date range/:/could not be verified/);
    assert.equal(calls.length,1);
  }
});
