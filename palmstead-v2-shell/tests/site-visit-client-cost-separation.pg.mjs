import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to an installed @electric-sql/pglite ESM entry point.');
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE));
const db = new PGlite();
const uuid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [staff, other, manager] = [1, 2, 3].map(uuid);
const [companyLead, staffLead, archivedLead, legacyForm, newForm] = [4, 5, 6, 7, 8].map(uuid);
const [oldCompany, oldStaff, oldUnverified, oldUnlinked, company, personal, waiting, draft, absent, blocked, conflict] =
  [11, 12, 13, 14, 21, 22, 23, 24, 25, 91, 92].map(uuid);
const past = '2026-01-01', post = '2026-01-02';
const at = async (actor) => db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
const rows = async (sql, params = []) => (await db.query(sql, params)).rows;
const one = async (sql, params = []) => (await rows(sql, params))[0];
const denied = async (sql, params, code, message) => assert.rejects(db.query(sql, params), (e) => e.code === code && message.test(e.message));
const apply = async (file) => db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8'));
const costs = 'select visit_id, agent_key, charge_pool, charge_agent_key, amount::text from public.site_visit_cost_allocations order by visit_id';
const booking = `insert into public.site_visits (id,agent_key,visit_date,attended,lead_id,client_pool) values ($1,$2,$3,$4,$5,$6)
  returning id, agent_key, lead_id, client_pool`;
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    grant usage on schema auth to authenticated,anon,service_role;
    create table public.profiles(id uuid primary key, agent_key text, name text, active boolean, role text, signature_data text);
    grant select on public.profiles to authenticated;
    create function public.my_key() returns text language sql stable as
      'select agent_key from public.profiles where id=auth.uid() and active';
    create function public.my_role() returns text language sql stable as
      'select role from public.profiles where id=auth.uid() and active';
    create function public.has_permission(p_key text) returns boolean language sql stable as
      'select coalesce(public.my_role()=''manager'' or (public.my_key()=''staff'' and p_key=''company_leads.view''),false)';
    create table public.leads(id uuid primary key,agent_key text,assigned_agent_key text,deleted_at timestamptz);
    create table public.site_visits(id uuid primary key, agent_key text not null, visit_date date not null,
      lead_id uuid references public.leads(id), attended boolean, deleted_at timestamptz);
    alter table public.site_visits enable row level security;
    grant select, insert, update on public.site_visits to authenticated;
    create policy reads on public.site_visits for select to authenticated
      using (agent_key=public.my_key() or public.has_permission('site_visits.view_all'));
    create policy creates on public.site_visits for insert to authenticated
      with check (agent_key=public.my_key() or public.my_role()='manager');
    create policy updates on public.site_visits for update to authenticated
      using (agent_key=public.my_key() or public.my_role()='manager');
    create table public.weekly_visit_forms (
       id uuid primary key, week_start date not null, visit_date date, status text not null,
       approved_by text, approved_by_name text, approved_signature text, finalized_at timestamptz, updated_at timestamptz,
       vehicle_rental_est numeric, drivers_tip_est numeric, fuel_est numeric, refreshment_est numeric, tnt_est numeric,
       vehicle_rental_act numeric, drivers_tip_act numeric, fuel_act numeric, refreshment_act numeric, tnt_act numeric,
       site_manager_name text
    );
    alter table public.weekly_visit_forms enable row level security;
    grant select,insert,update on public.weekly_visit_forms to authenticated;
    create policy forms_select on public.weekly_visit_forms for select to authenticated using (public.my_key() is not null);
    create table public.client_cost_attributions(lead_id uuid, source_type text, source_id uuid, amount numeric(14,2), note text,
      primary key(lead_id,source_type,source_id));
    create table public.expenses(category text, amount numeric(14,2), payment_method text, expense_date date, description text,
      logged_by text, logged_by_name text,status text,decision_note text,sva_form_id uuid);
  `);
  await apply('20261105120000_site_visit_attendance_field.sql');
  await apply('20261126171000_reconcile_site_visit_actual_costs.sql');
  await apply('20261126190000_visit_level_actual_cost_allocations.sql');
  await apply('20261201143255_site_visit_two_stage_approval.sql');
  await apply('20261204190000_site_visit_submitted_actual_attribution.sql');
  await db.exec(`create trigger fixture_finance_after_approval after update on public.weekly_visit_forms
      for each row execute function public.sync_sva_actual_costs_to_expenses()`);
  await db.query("insert into public.profiles values ($1,'staff','Staff',true,'agent',null),($2,'other','Other',true,'agent',null),($3,'manager','Management',true,'manager','signature')",[staff,other,manager]);
  await db.query("insert into public.leads values($1,'company','staff',null),($2,'staff',null,null),($3,'staff',null,now())",[companyLead,staffLead,archivedLead]);
  await db.query(`insert into public.site_visits values ($1,'staff',$5,$6,true,null),($2,'staff',$5,$7,true,null),
    ($3,'staff',$5,$8,true,null),($4,'staff',$5,null,true,null)`,[oldCompany,oldStaff,oldUnverified,oldUnlinked,past,companyLead,staffLead,archivedLead]);
  await db.query(`insert into public.weekly_visit_forms (id,week_start,visit_date,status,approved_by,finalized_at,actual_submitted_at,fuel_act)
    values ($1,'2025-12-29',$2,'Finalized','manager',now(),now(),100.01)`,[legacyForm,past]);
  const oldAllocation = await rows("select visit_id, agent_key, form_id, lead_id, amount::text, calculated_at::text from public.site_visit_cost_allocations order by visit_id");
  const oldLedger = await rows("select * from public.client_cost_attributions order by lead_id");
  await apply('20261203190000_guard_site_visit_lead_links.sql');
  await apply('20261206071500_separate_site_visit_recorder_and_client_cost.sql');
  assert.deepEqual(await rows("select visit_id, agent_key, form_id, lead_id, amount::text, calculated_at::text from public.site_visit_cost_allocations order by visit_id"), oldAllocation);
  assert.deepEqual(await rows("select * from public.client_cost_attributions order by lead_id"), oldLedger);
  assert.deepEqual((await rows(costs)).map(x=>[x.visit_id,x.agent_key,x.charge_pool,x.charge_agent_key,x.amount]),[
    [oldCompany,'staff','company',null,'25.00'],
    [oldStaff,'staff','personal','staff','25.00'],
    [oldUnverified,'staff','unknown',null,'25.00'],
    [oldUnlinked,'staff','unlinked',null,'25.01']
  ]);

  await db.exec('set role authenticated'); await at(staff);
  assert.deepEqual(await one(booking,[company,'staff',post,null,companyLead,'company']),{id:company,agent_key:'staff',lead_id:companyLead,client_pool:'company'});
  assert.equal((await one(booking,[personal,'staff',post,null,staffLead,'unlinked'])).client_pool,'personal');
  assert.equal((await one(booking,[waiting,'staff',post,null,null,'company'])).client_pool,'company');
  assert.equal((await one(booking,[draft,'staff',post,null,null,'unlinked'])).client_pool,'unlinked');
  await one(booking,[absent,'staff',post,null,companyLead,'company']);
  await denied(booking,[conflict,'staff',post,true,companyLead,'personal'],'23514',/different client group/);
  await denied('update public.site_visits set lead_id=$2 where id=$1',[waiting,staffLead],'23514',/different client group/);
  await denied('update public.site_visits set client_pool=$2 where id=$1',[company,'personal'],'23514',/cannot be changed directly/);
  await denied('select public.sync_site_visit_cost_attribution($1)',[post],'42501',/permission denied/);
  await db.query("insert into public.weekly_visit_forms (id,week_start,visit_date,status,fuel_act) values ($1,'2025-12-29',$2,'Open',100.03)",[newForm,post]);
  await at(other);
  await denied(booking,[blocked,'other',post,true,null,'company'],'42501',/Company Leads access/);
  assert.equal((await rows(costs)).length,0,'Other staff cannot read recorded allocations');
  await at(manager);
  await db.query("update public.weekly_visit_forms set estimate_approved_at=now() where id=$1",[newForm]);
  await at(staff);
  await denied("update public.weekly_visit_forms set actual_submitted_at=now() where id=$1",[newForm],'23514',/Resolve attendance/);
  await at(manager);
  for (const visit of [company,personal,waiting,draft,absent]) {
    await db.query('select public.set_site_visit_attendance($1,$2)',[visit,visit!==absent]);
  }
  await at(staff);
  await db.query("update public.weekly_visit_forms set actual_submitted_at=now() where id=$1",[newForm]);
  assert.equal((await rows(costs)).length,4,'Submitted actuals are not approved cost');
  await denied("update public.weekly_visit_forms set status='Finalized' where id=$1",[newForm],'42501',/Only Management/);
  await at(manager);
  await db.query("update public.weekly_visit_forms set status='Finalized' where id=$1",[newForm]);
  assert.deepEqual((await rows(costs)).slice(4).map(x=>[x.visit_id,x.agent_key,x.charge_pool,x.charge_agent_key,x.amount]),[
    [company,'staff','company',null,'25.00'],
    [personal,'staff','personal','staff','25.00'],
    [waiting,'staff','company',null,'25.00'],
    [draft,'staff','unlinked',null,'25.03']
  ]);
  await db.exec('reset role'); await at('');
  assert.deepEqual(await one('select sum(amount)::text as amount,count(*)::int as count from public.site_visit_cost_allocations where form_id=$1',[newForm]),{amount:'100.03',count:4});
  assert.deepEqual(await rows('select lead_id,amount::text from public.client_cost_attributions where source_id=$1 order by lead_id',[newForm]),[
    {lead_id:companyLead,amount:'25.00'},{lead_id:staffLead,amount:'25.00'}
  ]);
  assert.deepEqual(await rows("select amount::text,status from public.expenses where sva_form_id=$1",[newForm]),[{amount:'100.03',status:'pending'}]);
  await db.exec('set role authenticated'); await at(staff);
  await db.query('update public.site_visits set lead_id=$2 where id=$1',[draft,companyLead]);
  assert.equal((await one('select charge_pool from public.site_visit_cost_allocations where visit_id=$1',[draft])).charge_pool,'company');
  assert.equal((await one("select sum(amount)::text as amount from public.site_visit_cost_allocations where form_id=$1 and charge_agent_key='staff'",[newForm])).amount,'25.00');
  await db.exec('reset role'); await at('');
  assert.deepEqual(await one('select sum(amount)::text as amount,count(*)::int as count from public.site_visit_cost_allocations where form_id=$1',[newForm]),{amount:'100.03',count:4});
  assert.deepEqual(await rows('select lead_id,amount::text from public.client_cost_attributions where source_id=$1 order by lead_id',[newForm]),[
    {lead_id:companyLead,amount:'50.03'},{lead_id:staffLead,amount:'25.00'}
  ]);
  assert.deepEqual(await rows("select amount::text,status from public.expenses where sva_form_id=$1",[newForm]),[{amount:'100.03',status:'pending'}]);
  console.log('Site Visit separation passed: Staff booking to Company and own leads, Management estimate/actual approval, separate accounting without moving recorder, attended-only exact cedi total, preserved historic rows, and late exact-link recalculation.');
} finally {
  await db.close();
}
