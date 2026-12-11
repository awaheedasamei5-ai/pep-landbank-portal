import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const pglitePath = process.env.PGLITE_MODULE;
if (!pglitePath) throw new Error('Set PGLITE_MODULE to the installed PGlite ESM entry point.');
const { PGlite } = await import(pathToFileURL(pglitePath).href);
const db = await PGlite.create();
const migration = await readFile(new URL('../supabase/migrations/20261211182000_finance_receipt_approval_history.sql', import.meta.url), 'utf8');
const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const lead = uuid(1);
const [first, second, backdated, legacy, other] = [2, 3, 4, 5, 6].map(uuid);
const load = async id => (await db.query('select payments from finance_receipt_approval_history where payment_id=$1', [id])).rows[0]?.payments;
const approve = (id, amount, decidedAt = '2026-12-10T12:00:00Z') => db.query(`
  update payments set status='approved', decided_at=$2, paid_after_approval=$3,
    balance_after_approval=1000-$3::numeric, contract_total_at_approval=1000 where id=$1
`, [id, decidedAt, amount]);

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create table public.payments (
      id uuid primary key, lead_id uuid not null, owner text not null,
      amount numeric not null, payment_date date not null, payment_method text,
      reference_number text, receipt_number text, status text not null,
      decided_at timestamptz, paid_after_approval numeric, balance_after_approval numeric,
      contract_total_at_approval numeric, approval_snapshot_is_legacy boolean not null default false
    );
    alter table public.payments enable row level security;
    grant select on public.payments to authenticated;
    create policy fixture_payment_visibility on public.payments for select to authenticated
      using (owner=current_setting('fixture.viewer', true) or current_setting('fixture.viewer', true)='manager');
  `);
  await db.query(`
    insert into payments(id,lead_id,owner,amount,payment_date,status)
    values ($1,$6,'staff-a',299.99,'2026-12-10','pending'),
      ($2,$6,'staff-b',0.01,'2026-12-10','pending'),
      ($3,$6,'staff-b',12,'2026-12-09','pending'),
      ($4,$7,'staff-a',50,'2026-12-08','approved'),
      ($5,$7,'staff-b',30,'2026-12-09','pending')
  `, [first, second, backdated, legacy, other, lead, uuid(7)]);
  await db.exec(migration);
  await approve(first, 299.99);
  await approve(second, 300, '2026-12-10T12:00:00Z');
  await approve(backdated, 312, '2026-12-11T12:00:00Z');
  const firstHistory = await load(first);
  const secondHistory = await load(second);
  assert.deepEqual(firstHistory.map(row => [row.id, row.amount]), [[first, 299.99]]);
  assert.deepEqual(secondHistory.map(row => [row.id, row.amount]), [[first, 299.99], [second, 0.01]]);
  assert.deepEqual((await load(backdated)).map(row => row.id), [first, second, backdated]);

  await db.query("update payments set status='voided', reference_number='reversed' where id=$1", [first]);
  assert.deepEqual(await load(second), secondHistory);
  await db.query("update payments set receipt_number='ISSUED-LATER' where id=$1", [second]);
  assert.deepEqual(await load(second), secondHistory);
  assert.equal(await load(legacy), undefined);
  await approve(other, 90);
  assert.equal(await load(other), undefined, 'Incomplete history must not be represented as the full approved total');

  await db.exec("set role authenticated; select set_config('fixture.viewer', 'staff-b', false)");
  assert.equal(await load(second), undefined, 'A receipt viewer must also be authorized for every history row');
  await db.exec("select set_config('fixture.viewer', 'manager', false)");
  assert.deepEqual(await load(second), secondHistory);
  assert.equal(await load(first), undefined, 'A voided receipt has no newly accessible approval history');
  console.log('PASS approval-time membership, same-time approvals, backdates, voids, legacy fallback and scoped history visibility');
} finally {
  await db.close();
}
