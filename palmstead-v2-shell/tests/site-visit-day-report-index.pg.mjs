import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to the installed PGlite ESM entry.');
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE));
const db = new PGlite();
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const value = async (sql, params = []) => Object.values((await rows(sql, params))[0])[0];
const view = 'public.sve_day_report_index';
const oldColumns = ['id','visit_date','status','sent_at','report_pdf_path','scheduled_client_count'];
async function scope(role) { await db.query("select set_config('fixture.access',$1,false)", [role]); }
try {
  // Fictional table, exact production SELECT/UPDATE authorization shape.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    create function public.has_permission(key text) returns boolean language sql stable
    as $$select case current_setting('fixture.access',true)
      when 'manager' then key in ('site_visit_experience.view_reports','site_visit_experience.manage_reports')
      when 'viewer' then key = 'site_visit_experience.view_reports'
      when 'manage-only' then key = 'site_visit_experience.manage_reports'
      else false end$$;
    create table public.sve_day_reports(
      id uuid primary key, visit_date date not null unique, status text not null,
      sent_at timestamptz, report_pdf_path text, entries jsonb not null,
      site_summary text, site_summary_ai text, day_review jsonb not null default '{}');
    alter table public.sve_day_reports enable row level security;
    create policy sve_day_reports_staff_sel on public.sve_day_reports for select to authenticated
      using(public.has_permission('site_visit_experience.view_reports'));
    create policy sve_day_reports_staff_upd on public.sve_day_reports for update to authenticated
      using(public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'))
      with check(public.has_permission('site_visit_experience.manage_reports') and public.has_permission('site_visit_experience.view_reports'));
    insert into public.sve_day_reports(id,visit_date,status,sent_at,report_pdf_path,entries,site_summary,site_summary_ai,day_review)
    select md5('fictional:' || n)::uuid, date '2023-01-01' + n,
      'sent', '2023-01-01'::timestamptz + n * interval '1 day', 'fixture/' || n || '.pdf',
      case when n=0 then '[]'::jsonb when n=1 then '{"legacy":"non-array"}'::jsonb
           else jsonb_build_array(jsonb_build_object('clientName','Fictional client','clientContact','0200000000','managerNotesAi',repeat('private-fictional ',180))) end,
      repeat('private fictional summary ',18),repeat('fictional ai narrative ',20),'{"review":"not for archive list"}'::jsonb
    from generate_series(0,1000) n;
    insert into public.sve_day_reports values(md5('draft')::uuid,'2026-12-30','draft',null,null,'[{}]','draft-private',null,'{}');
  `);
  await db.exec(await readFile(new URL('../supabase/migrations/20261230233229_sve_day_report_index.sql', import.meta.url),'utf8'));
  const opts = await value("select reloptions from pg_class where oid='public.sve_day_report_index'::regclass");
  assert.ok(opts.includes('security_invoker=true') && opts.includes('security_barrier=true'));
  for (const role of ['anon','service_role']) {
    assert.equal(await value("select has_table_privilege($1,'public.sve_day_report_index','select')",[role]),false);
  }
  for (const privilege of ['insert','update','delete']) {
    assert.equal(await value("select has_table_privilege('authenticated','public.sve_day_report_index',$1)",[privilege]),false);
  }
  await db.exec('set role authenticated');
  await scope('viewer');
  const reports = await rows(`select * from ${view} order by visit_date desc,id asc`);
  assert.equal(reports.length,1001);
  assert.deepEqual(Object.keys(reports[0]),oldColumns);
  assert.equal(reports.at(-1).scheduled_client_count,0);
  assert.equal(reports.at(-2).scheduled_client_count,0);
  assert.equal(reports[0].scheduled_client_count,1);
  assert.ok(reports.every(r=>r.status==='sent'));
  assert.doesNotMatch(JSON.stringify(reports),/Fictional client|0200000000|private-fictional|fictional ai narrative|draft-private/);
  const old=await rows("select * from public.sve_day_reports where status='sent' order by visit_date desc,id asc");
  assert.deepEqual(reports.map(r=>[r.id,r.scheduled_client_count]),old.map(r=>[r.id,Array.isArray(r.entries)?r.entries.length:0]));
  const oldBytes=Buffer.byteLength(JSON.stringify(old)), newBytes=Buffer.byteLength(JSON.stringify(reports));
  const last=await rows(`select * from ${view} order by visit_date desc,id asc offset 1000 limit 1`);
  assert.equal(last[0].id,reports.at(-1).id);
  await scope('manager');
  const draft=await rows(`select * from ${view} where status='draft'`);
  assert.equal(draft.length,1);
  assert.equal(await value(`select count(*)::int from ${view}`),1002);
  await assert.rejects(db.query(`update ${view} set status='sent' where status='draft'`),e=>e.code==='42501');
  for (const role of ['denied','manage-only']) {
    await scope(role);
    assert.equal(await value(`select count(*)::int from ${view}`),0);
  }
  await db.exec('reset role; set role anon');
  await assert.rejects(db.query(`select * from ${view}`),e=>e.code==='42501');
  console.log(JSON.stringify({published:reports.length,management:1002,oldBytes,newBytes,reductionPercent:100*(1-newBytes/oldBytes),viewOnlyNoDraft:true,permissionDenied:true,readOnly:true,exactCount:true}));
} finally {
  await db.close();
}
