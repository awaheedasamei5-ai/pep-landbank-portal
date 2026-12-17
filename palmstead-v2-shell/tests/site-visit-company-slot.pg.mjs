import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const fixture=process.env.PALMSTEAD_COMPANY_SLOT_PG_FIXTURE;
assert.match(fixture??'',/^\/tmp\/palmstead-company-slot-[a-zA-Z0-9]+$/);
const {Client}=createRequire(import.meta.url)(process.env.PALMSTEAD_PG_CLIENT??'pg');
const connect=async()=>{const c=new Client({host:'127.0.0.1',port:21583,database:'postgres',user:'agent'});await c.connect();return c;};
const admin=await connect(),staffA=await connect(),staffB=await connect();
const first=r=>Object.values(r.rows[0])[0];
const duplicate={code:'23505',constraint:'site_visits_company_lead_exact_slot_uidx'};
const L='b1000000-0000-4000-8000-000000000001',other='b1000000-0000-4000-8000-000000000002';
const date='2027-01-03';
const migration=await readFile(new URL('../supabase/migrations/20261217145946_unique_company_lead_visit_slot.sql',import.meta.url),'utf8');
const add=(c,{staff='staff-a',lead=L,pool='company',site='Royal Palm Enclave',day=date,slot='Sunday 9:00am',status='Pending',deleted=null}={})=>c.query(
  'insert into public.site_visits(agent_key,lead_id,client_pool,site,visit_date,visit_time,status,deleted_at) values($1,$2,$3,$4,$5,$6,$7,$8) returning id',
  [staff,lead,pool,site,day,slot,status,deleted]).then(first);
const assertBlocked=async(waiter,holder)=>{
  for(let i=0;i<80;i++){
    if(first(await admin.query('select pg_blocking_pids($1)',[waiter.processID])).includes(holder.processID))return;
    await new Promise(r=>setTimeout(r,15));
  }
  assert.fail('Expected row-conflict wait was not observed.');
};
try{
  assert.equal(first(await admin.query('show data_directory')),fixture+'/data');
  await admin.query(`
    create role authenticated; create role anon; create role service_role;
    create table public.site_visits(id uuid primary key default gen_random_uuid(), agent_key text not null,
      lead_id uuid, client_pool text, site text, visit_date date, visit_time text, status text, deleted_at timestamptz);
    alter table public.site_visits enable row level security;
    create policy test_read on public.site_visits for select to authenticated using (agent_key=current_setting('fixture.staff',true));
    create policy test_insert on public.site_visits for insert to authenticated with check (agent_key=current_setting('fixture.staff',true));
    create policy test_update on public.site_visits for update to authenticated using (agent_key=current_setting('fixture.staff',true));
    grant select,insert,update on public.site_visits to authenticated;`);
  const old=await add(admin);
  const duplicateHistory=await add(admin,{staff:'staff-b',slot:'09:00:00'});
  await assert.rejects(admin.query(migration),duplicate);
  assert.equal(first(await admin.query('select count(*)::int from public.site_visits')),2);
  assert.equal(first(await admin.query("select to_regnamespace('app_site_visit_private') is null")),true);
  await admin.query('delete from public.site_visits where id=$1',[duplicateHistory]);
  await admin.query(migration);
  assert.equal(first(await admin.query("select has_schema_privilege('authenticated','app_site_visit_private','USAGE')")),false);
  assert.equal(first(await admin.query("select has_function_privilege('anon','app_site_visit_private.company_slot_minute(text)','EXECUTE')")),false);
  const act=async(c,key)=>{await c.query('set role authenticated');await c.query("select set_config('fixture.staff',$1,false)",[key]);};
  await act(staffA,'staff-a');await act(staffB,'staff-b');
  assert.equal(first(await staffB.query('select count(*)::int from public.site_visits')),0);
  await assert.rejects(add(staffB,{staff:'staff-b',site:' Royal  palm  enclave ',slot:'09:00:00'}),duplicate);
  await add(staffB,{staff:'staff-b',site:'Nova Royale'});
  await add(staffB,{staff:'staff-b',slot:'09:30'});
  await add(staffB,{staff:'staff-b',day:'2027-01-04'});
  await add(staffB,{staff:'staff-b',lead:other});
  await add(staffB,{staff:'staff-b',lead:null});
  await add(staffB,{staff:'staff-b',lead:null});
  await add(staffB,{staff:'staff-b',slot:null});
  await add(staffB,{staff:'staff-b',slot:null});
  await add(staffB,{staff:'staff-b',pool:'personal'});
  // Linking or moving an existing visit into the occupied slot is blocked too.
  const unlinked=await add(staffB,{staff:'staff-b',lead:null,pool:'unlinked'});
  await assert.rejects(staffB.query("update public.site_visits set lead_id=$1,client_pool='company' where id=$2",[L,unlinked]),duplicate);
  const movable=await add(staffB,{staff:'staff-b',slot:'10:00'});
  await assert.rejects(staffB.query("update public.site_visits set visit_time='09:00' where id=$1",[movable]),duplicate);
  assert.equal(first(await staffB.query('select visit_time from public.site_visits where id=$1',[movable])),'10:00');
  await staffA.query("update public.site_visits set status='Cancelled',deleted_at=clock_timestamp() where id=$1",[old]);
  await add(staffB,{staff:'staff-b',slot:'09:00'});
  console.log('PASS historical conflict rolls migration back intact; active exact slots checked across recorders without granting record access');
  console.log('PASS distinct slots, estates, dates, leads, unlinked and untimed visits remain allowed; cancellation reopens the slot');

  // Two independent staff transactions. PostgreSQL waits for the other
  // transaction’s index entry rather than trusting a browser pre-check.
  const slot='11:15',day='2027-01-05';
  await staffA.query('begin');
  await add(staffA,{slot,day});
  const competitor=add(staffB,{staff:'staff-b',slot:'Tuesday 11:15 am',day}).then(value=>({value}),error=>({error}));
  await assertBlocked(staffB,staffA);
  await staffA.query('commit');
  const result=await competitor;
  assert.equal(result.error?.code,'23505');
  assert.equal(result.error?.constraint,duplicate.constraint);
  assert.equal(first(await admin.query('select count(*)::int from public.site_visits where visit_date=$1 and lead_id=$2',[day,L])),1);
  console.log('PASS simultaneous exact Company Lead booking leaves one committed row');

  const day2='2027-01-06';
  await staffA.query('begin');
  await add(staffA,{slot,day:day2});
  const afterRollback=add(staffB,{staff:'staff-b',slot,day:day2}).then(value=>({value}),error=>({error}));
  await assertBlocked(staffB,staffA);
  await staffA.query('rollback');
  assert.ok((await afterRollback).value);
  console.log('PASS rollback of the first booking lets the second staff request save');
}finally{
  await Promise.all([admin.end(),staffA.end(),staffB.end()]);
}
