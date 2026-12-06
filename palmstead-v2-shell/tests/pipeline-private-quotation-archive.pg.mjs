import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { computeLeadQuotationTotals } from '../src/webnext/features/quotation/lib/quotationLogic.ts';
import { bucket, saveVerifiedQuotation, readVerifiedQuotation } from '../supabase/functions/private-quotation-original/quotation-original-storage-protocol.mjs';

const location = process.env.PGLITE_MODULE;
if (!location) throw new Error('Set PGLITE_MODULE to the local PGlite index.js. No network/backend is used.');
const { PGlite } = await import(pathToFileURL(location).href);
const db = await PGlite.create();
const id = n => 'aa8800aa-1000-4a00-8000-' + String(n).padStart(12, '0');
const people = { staff: id(1), staff2: id(2), manager: id(3), inactive: id(4), unlinked: id(5), manager2: id(6) };
const leads = { own: id(20), other: id(21), company: id(22), archived: id(23) };
const payloads = new Map();
let savedObjectCount = 0;
const run = async (sql, args = []) => (await db.query(sql, args)).rows;
async function as(actor, role = 'authenticated') {
  await db.exec('reset role');
  await db.query("select set_config('fixture.uid',$1,false)", [actor ?? '']);
  assert.ok(['anon', 'authenticated', 'service_role'].includes(role));
  await db.exec(`set role ${role}`);
}
async function pdf(pricing) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage();
  for (const [i, text] of [
    'Fictional quotation', `List ${pricing.listTotal} | discount ${pricing.discountTotal}`,
    `Final ${pricing.grand} | ${pricing.planMonths} installments of ${pricing.monthlyDue}`,
  ].entries()) page.drawText(text, { x: 50, y: 500 - i * 32, font });
  return Buffer.from(await doc.save());
}
const quote = { plotType: 'Full Plot', noPlots: 1, paymentPlan: '6 Months', netTotal: 24000, grandTotal: 24000, depositTarget: 0 };
const config = { fullPrice: 30000, fullDiscount: 6000, int6: 0 };
const p1 = computeLeadQuotationTotals(config, { ...quote, unitPrice: 30000, discount: 6000 });
const p2 = computeLeadQuotationTotals(config, { ...quote, unitPrice: 32000, discount: 8000 });
assert.deepEqual(p1.schedule, p2.schedule);
assert.equal(p1.grand, p2.grand);
assert.notEqual(p1.listTotal, p2.listTotal);
assert.notEqual(p1.discountTotal, p2.discountTotal);
const one = await pdf(p1), two = await pdf(p2);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function draft(n, bytes = one, extra = {}) {
  return { lead_id: leads.own, actor_id: people.manager, expected_owner: 'alpha', source_lead_version: 7,
    request_id: id(n), sha256: hash(bytes), pdf_base64: bytes.toString('base64'), ...extra };
}
function reserve(p) {
  return run('select * from public.reserve_pipeline_quotation_original($1,$2,$3,$4,$5,$6,$7)', [
    p.p_lead_id, p.p_expected_actor_id, p.p_expected_owner, p.p_source_lead_version,
    p.p_request_id, p.p_content_sha256, p.p_byte_length,
  ]);
}
const expectedArgs = d => ({
  p_lead_id: d.lead_id, p_expected_actor_id: d.actor_id, p_expected_owner: d.expected_owner,
  p_source_lead_version: d.source_lead_version, p_request_id: d.request_id,
  p_content_sha256: d.sha256, p_byte_length: Buffer.from(d.pdf_base64, 'base64').length,
});
function commit(p) {
  return run('select * from public.commit_pipeline_quotation_original($1,$2,$3,$4,$5,$6)', [
    p.p_lead_id, p.p_archive_id, p.p_actor_id, p.p_request_id, p.p_readback_sha256, p.p_readback_bytes,
  ]);
}
const list = lead => run('select * from public.list_pipeline_quotation_versions($1)', [lead]);
const readable = async path => !!(await run('select id from storage.objects where bucket_id=$1 and name=$2', [bucket, path])).length;
function transport(actor, mode = {}) {
  return {
    async reserve(p) { await as(null, 'service_role'); return reserve(p); },
    async insertOnly(path, bytes) {
      await as(null, 'service_role');
      if (mode.noUpload || payloads.has(path)) throw new Error('Fixture storage upload rejected/conflicted');
      await db.query('insert into storage.objects(bucket_id,name,metadata) values($1,$2,$3)', [bucket, path, { size: bytes.length }]);
      payloads.set(path, Buffer.from(bytes));
      savedObjectCount++;
      if (mode.uncertainUpload) throw new Error('Fixture upload committed before the reply was lost');
    },
    async lookup(args) {
      await as(null, 'service_role');
      const rows = await run('select * from public.lookup_pipeline_quotation_object($1,$2,$3)', [args.p_lead_id, args.p_archive_id, args.p_actor_id]);
      return JSON.parse(JSON.stringify(rows, (_, value) => typeof value === 'bigint' ? String(value) : value));
    },
    async freshRead(path) {
      let stored = payloads.get(path);
      if (!stored) throw new Error('Fixture missing object');
      if (mode.tamperedRead) {
        stored = Buffer.from(stored);
        stored[40] ^= 1;
      }
      return new Blob([stored]).stream();
    },
    async commit(p) {
      if (mode.revokeBeforeCommit) {
        await db.exec('reset role');
        await run('update public.profiles set active=false where id=$1', [actor]);
      }
      await as(null, 'service_role');
      const result = await commit(p);
      if (mode.uncertainCommit) throw new Error('Fixture commit succeeded before the reply was lost');
      return result;
    },
  };
}

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''fixture.uid'',true),'''')::uuid';
    create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id),
      name text not null, metadata jsonb, unique(bucket_id,name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, anon, service_role;
    grant select, insert, update, delete on table storage.objects to authenticated, anon, service_role;
    -- Existing broadly permissive policy: new restrictive guard must win.
    create policy fixture_permissive on storage.objects for all to authenticated, anon using (true) with check (true);
    create table public.profiles(id uuid primary key, agent_key text, role text, active boolean);
    create table public.leads(id uuid primary key, name text, agent_key text, version bigint, deleted_at timestamptz);
    insert into public.profiles values ('${people.staff}','alpha','agent',true), ('${people.staff2}','beta','agent',true),
      ('${people.manager}','management','manager',true), ('${people.manager2}','second-manager','manager',true), ('${people.inactive}','inactive','manager',false);
    insert into public.leads values ('${leads.own}','Same fictional client','alpha',7,null),
      ('${leads.other}','Same fictional client','beta',9,null), ('${leads.company}','Fictional company lead','company',2,null),
      ('${leads.archived}','Archived','alpha',4,now());
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261206095116_private_quotation_archive_restricted_pilot.sql', import.meta.url), 'utf8'));
  // PGlite has no Storage service; model the row the real Storage API creates.
  await run("insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types) values ($1,$1,false,2097152,array['application/pdf'])", [bucket]);
  await run('insert into app_quotation_private.pilot_access values ($1,$2),($3,$2),($3,$4)', [people.manager, leads.own, people.manager2, leads.company]);
  for (const actor of [people.staff, people.inactive, people.unlinked, null, people.staff2]) {
    await as(actor, actor ? 'authenticated' : 'anon');
    await assert.rejects(() => reserve(expectedArgs(draft(31, one, { actor_id: actor }))), { code: '42501' });
    await assert.rejects(() => list(leads.own), { code: '42501' });
  }
  await as(people.manager);
  await assert.rejects(() => run('select * from app_quotation_private.versions'), { code: '42501' });
  await assert.rejects(() => run('insert into storage.objects(bucket_id,name) values($1,$2)', [bucket, 'forged.pdf']), { code: '42501' });
  await assert.rejects(() => commit({}), { code: '42501' });
  await assert.rejects(() => run('select * from public.lookup_pipeline_quotation_object($1,$2,$3)', [leads.own, id(100), people.manager]), { code: '42501' });
  await assert.rejects(() => reserve(expectedArgs(draft(35))), { code: '42501' });
  assert.deepEqual(await list(leads.own), []);
  await as(null, 'service_role');
  await assert.rejects(() => reserve(expectedArgs(draft(35, one, { source_lead_version: 6 }))), { code: '22023' });
  await assert.rejects(() => reserve(expectedArgs(draft(35, one, { actor_id: people.staff }))), { code: '42501' });

  // Browser has no upload rights. An interrupted server save can leave only
  // one private pending object, and a second manager still cannot read it.
  const work = draft(40);
  await assert.rejects(() => saveVerifiedQuotation(work, people.manager, transport(people.manager, { tamperedRead: true })), { status: 422 });
  assert.equal(savedObjectCount, 1);
  await as(people.manager2);
  assert.deepEqual(await list(leads.own), []);
  const pending = [...payloads.keys()][0];
  assert.equal(await readable(pending), false);
  await assert.rejects(() => readVerifiedQuotation({ lead_id: leads.own, archive_id: pending.split('/')[1].slice(0, -4) },
    people.manager2, transport(people.manager2)), { code: '42501' });
  await assert.rejects(() => saveVerifiedQuotation(work, people.manager, transport(people.manager, { uncertainCommit: true })), /reply was lost/);
  const [v1] = await saveVerifiedQuotation(work, people.manager, transport(people.manager));
  assert.equal(v1.version_no, 1);
  assert.equal(savedObjectCount, 1);
  const [v2] = await saveVerifiedQuotation(draft(41, two), people.manager, transport(people.manager, { uncertainUpload: true }));
  assert.equal(v2.version_no, 2);
  assert.notEqual(v1.content_sha256, v2.content_sha256);
  await assert.rejects(() => saveVerifiedQuotation(draft(40, two), people.manager, transport(people.manager)), { code: '22023' });

  await as(people.manager2);
  assert.deepEqual((await list(leads.own)).map(row => row.archive_id), [v1.archive_id, v2.archive_id]);
  for (const [v, bytes] of [[v1, one], [v2, two]]) {
    const path = `${leads.own}/${v.archive_id}.pdf`;
    const [opened] = await readVerifiedQuotation({ lead_id: leads.own, archive_id: v.archive_id }, people.manager2, transport(people.manager2));
    assert.equal(opened.storage_object_id, undefined);
    assert.deepEqual(Buffer.from(opened.pdf_base64, 'base64'), bytes);
    await assert.rejects(() => readVerifiedQuotation({ lead_id: leads.other, archive_id: v.archive_id }, people.manager2, transport(people.manager2)), { code: '42501' });
    await assert.rejects(() => readVerifiedQuotation({ lead_id: leads.own, archive_id: v.archive_id }, people.manager2, transport(people.manager2, { tamperedRead: true })), { status: 422 });
    await as(people.manager2);
    assert.equal(await readable(path), false);
    assert.deepEqual(await run('delete from storage.objects where name=$1 returning id', [path]), []);
    assert.deepEqual(await run("update storage.objects set metadata='{}' where name=$1 returning id", [path]), []);
  }
  for (const actor of [people.staff, people.staff2, people.inactive, null]) {
    await as(actor, actor ? 'authenticated' : 'anon');
    assert.equal(await readable(`${leads.own}/${v1.archive_id}.pdf`), false);
    await assert.rejects(() => readVerifiedQuotation({ lead_id: leads.own, archive_id: v1.archive_id }, actor, transport(actor)),
      actor ? { code: '42501' } : { status: 403 });
  }
  await assert.rejects(() => saveVerifiedQuotation(draft(45, two), people.manager, transport(people.manager, { revokeBeforeCommit: true })), { code: '42501' });
  await as(people.manager2);
  assert.equal((await list(leads.own)).length, 2);
  assert.equal(await readable([...payloads.keys()].at(-1)), false);
  await db.exec('reset role');
  await run('update public.leads set deleted_at=now() where id=$1', [leads.own]);
  await as(people.manager2);
  assert.equal(await readable(`${leads.own}/${v1.archive_id}.pdf`), false);
  await assert.rejects(() => list(leads.own), { code: '42501' });
  await assert.rejects(() => readVerifiedQuotation({ lead_id: leads.own, archive_id: v1.archive_id }, people.manager2, transport(people.manager2)), { code: '42501' });
  await db.exec('reset role');
  const [{ mean_row_bytes, storage_fixture_pdf_bytes }] = await run(`select round(avg(pg_column_size(v)))::int as mean_row_bytes,
    sum(v.byte_length)::int as storage_fixture_pdf_bytes from app_quotation_private.versions v`);
  console.log(`Fixture mean metadata tuple: ${mean_row_bytes} bytes excluding indexes and page overhead; three PDF versions/reservations: ${storage_fixture_pdf_bytes} object bytes.`);
  assert.equal((await run("select count(*)::int as inline_pdf_columns from information_schema.columns where table_schema='app_quotation_private' and data_type = 'bytea'"))[0].inline_pdf_columns, 0);
  // Reserve budget includes private pending rows, even without objects.
  await run(`insert into app_quotation_private.versions
    (lead_id, owner_at_archive, source_lead_version, archived_by, request_id, content_sha256, byte_length)
    select $1,'beta',9,$2,gen_random_uuid(),repeat('a',64),2097152 from generate_series(1,16)`, [leads.other, people.manager2]);
  await as(null, 'service_role');
  await assert.rejects(() => reserve(expectedArgs(draft(77, one, {
    lead_id: leads.company, actor_id: people.manager2, expected_owner: 'company', source_lead_version: 2,
  }))), { code: '54000' });
  await db.exec('reset role');
  console.log('PASS: isolated writer with actual-byte readback, no browser writes, pending isolation, retry, byte-identical versions, revoked roles, and Storage metadata-only schema.');
} finally { await db.close(); }
