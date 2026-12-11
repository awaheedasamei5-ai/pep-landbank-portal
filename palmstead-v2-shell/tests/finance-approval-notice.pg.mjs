import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const pglitePath = process.env.PGLITE_MODULE;
if (!pglitePath) throw new Error('Set PGLITE_MODULE to the installed PGlite ESM entry point.');
const { PGlite } = await import(pathToFileURL(pglitePath).href);
const db = await PGlite.create();
const routine = 'public.approve_payment(uuid)';
const oldNotice = "|| v_lead.name || ' was approved and the receipt has been sent.'";
const newNotice = "|| v_lead.name || ' was approved.'";
const migration = (name) => readFile(new URL('../supabase/migrations/' + name, import.meta.url), 'utf8');
const original = await migration('20261025013000_allocation_sms_via_payment_approval.sql');
const patch = await migration('20261211180000_finance_approval_notice_state.sql');

async function inspectRoutine() {
  const result = await db.query(
    'select pg_get_functiondef(oid) as definition, proacl::text as grants from pg_proc where oid = $1::regprocedure',
    [routine],
  );
  return result.rows[0];
}

try {
  await db.exec(original.slice(original.indexOf('create or replace function')));
  await db.exec(`revoke all on function ${routine} from public`);
  const before = await inspectRoutine();
  assert.ok(before.definition.includes(oldNotice));
  await db.exec(patch);
  const corrected = { definition: before.definition.replace(oldNotice, newNotice), grants: before.grants };
  assert.deepEqual(await inspectRoutine(), corrected);

  await db.exec(patch);
  assert.deepEqual(await inspectRoutine(), corrected);

  const drifted = corrected.definition.replace(newNotice, "|| v_lead.name || ' has entered review.'");
  await db.exec(drifted);
  await assert.rejects(db.exec(patch), /Unexpected payment approval notice/);
  assert.deepEqual(await inspectRoutine(), { definition: drifted, grants: corrected.grants });

  const duplicateNotice = before.definition.replace(oldNotice, oldNotice + oldNotice);
  await db.exec(duplicateNotice);
  await assert.rejects(db.exec(patch), /Unexpected payment approval notice/);
  assert.deepEqual(await inspectRoutine(), { definition: duplicateNotice, grants: corrected.grants });

  console.log('PASS notice-only change, execute grants, rerun, and refusal on unexpected or duplicate wording');
} finally {
  await db.close();
}
