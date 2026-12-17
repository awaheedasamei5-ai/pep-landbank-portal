import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const directory = process.env.PALMSTEAD_ATTENDANCE_PG_FIXTURE;
assert.match(directory ?? '', /^\/tmp\/palmstead-attendance-pg-[a-zA-Z0-9]+$/);
const { Client } = createRequire(import.meta.url)(process.env.PALMSTEAD_PG_CLIENT ?? 'pg');
const connect = async () => {
  const client = new Client({ host: '127.0.0.1', port: 21582, database: 'postgres', user: 'agent', application_name: 'local-attendance-fixture' });
  await client.connect();
  return client;
};
const admin = await connect(), owner = await connect(), manager = await connect();
const A = 'a0000000-0000-4000-8000-000000000001', M = 'a0000000-0000-4000-8000-000000000002';
const B = 'a0000000-0000-4000-8000-000000000003', I = 'a0000000-0000-4000-8000-000000000004';
const E = 'a0000000-0000-4000-8000-000000000005';
const V = 'b0000000-0000-4000-8000-000000000001';
const first = (result) => Object.values(result.rows[0])[0];
const fixture = (file) => readFile(new URL('../supabase/migrations/'+file,import.meta.url), 'utf8');
const as = async (c, uid) => { await c.query('reset role'); await c.query('set role authenticated'); await c.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]); };
const write = (c, attended, expectedDate, rawTime, expectedAttended = null, expectedAgent = 'staff-a') =>
  c.query('select public.set_site_visit_attendance_for_snapshot($1,$2,$3,$4,$5,$6)',[V,attended,expectedDate,rawTime,expectedAgent,expectedAttended]).then(first);
const actual = () => admin.query('select attended from public.site_visits where id = $1',[V]).then(first);
const blocked = async (waiting, holding) => {
  for(let n=0;n<80;n++){
    const blockers = first(await admin.query('select pg_blocking_pids($1)',[waiting.processID]));
    if(blockers.includes(holding.processID)) return;
    await new Promise(resolve=>setTimeout(resolve,15));
  }
  throw new Error('Did not observe the expected row-lock wait.');
};
try {
  assert.equal(first(await admin.query('show data_directory')), directory+'/data');
  await admin.query(`
    create role authenticated; create role anon;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to authenticated,anon;
    create table public.profiles(id uuid primary key, agent_key text, role text, active boolean not null);
    create table public.permissions(key text primary key);
    create table public.role_permissions(role text, permission_key text, primary key(role, permission_key));
    create table public.staff_permission_overrides(staff_key text, permission_key text, granted boolean);
    insert into public.permissions values('site_visits.view_all');
    insert into public.staff_permission_overrides values('staff-b','site_visits.view_all',false);
    create table public.site_visits(id uuid primary key, agent_key text not null, visit_date date, visit_time text, deleted_at timestamptz);
    alter table public.site_visits enable row level security;`);
  const authBody=(await fixture('20261031050000_active_staff_identity_boundary.sql')).split('drop policy if exists p_profiles_ins')[0];
  await admin.query(authBody);
  await admin.query(await fixture('20261031035000_restore_permission_contract.sql'));
  await admin.query(`
    create policy site_visits_sel on public.site_visits for select to public
      using (agent_key=public.my_key() or public.has_permission('site_visits.view_all'));
    create policy site_visits_upd on public.site_visits for update to public
      using (agent_key=public.my_key() or public.my_role()='manager')
      with check (agent_key=public.my_key() or public.my_role()='manager');
    grant select,update on public.site_visits to authenticated;
    insert into public.profiles values
      ('${A}','staff-a','agent',true),('${M}','manager-m','manager',true),
      ('${B}','staff-b','agent',true),('${I}','inactive','manager',false),('${E}','elias','agent',true);`);
  await admin.query(await fixture('20261105120000_site_visit_attendance_field.sql'));
  const legacySql = () => admin.query("select pg_get_functiondef('public.set_site_visit_attendance(uuid, boolean)'::regprocedure)").then(first);
  const legacy = await legacySql();
  await admin.query(await fixture('20261217144313_site_visit_attendance_snapshot.sql'));
  assert.equal(await legacySql(),legacy,'legacy attendance RPC must remain unchanged');
  assert.deepEqual((await admin.query("select prosecdef,has_function_privilege('anon',oid,'EXECUTE') anon,has_function_privilege('authenticated',oid,'EXECUTE') staff from pg_proc where oid='public.set_site_visit_attendance_for_snapshot(uuid, boolean, date, text, text, boolean)'::regprocedure")).rows,[{prosecdef:false,anon:false,staff:true}]);
  await as(owner,A); await as(manager,M);
  await owner.query("set time zone 'Pacific/Auckland'");
  await manager.query("set time zone 'America/Los_Angeles'");
  const {today,yesterday,tomorrow,early,late}=(await admin.query(`select
    (clock_timestamp() at time zone 'Africa/Accra')::date::text today,
    ((clock_timestamp() at time zone 'Africa/Accra')::date-1)::text yesterday,
    ((clock_timestamp() at time zone 'Africa/Accra')::date+1)::text tomorrow,
    to_char((clock_timestamp() at time zone 'Africa/Accra')- interval '5 minutes','HH24:MI:SS') early,
    to_char((clock_timestamp() at time zone 'Africa/Accra')+ interval '5 minutes','HH24:MI:SS') late`)).rows[0];
  assert.ok(early<late,'run the local same-day case outside the ten-minute midnight boundary');
  const reset=(date,time,attended=null,deleted=false)=>admin.query(
    `insert into public.site_visits(id,agent_key,visit_date,visit_time,attended,deleted_at)
    values($1,'staff-a',$2,$3,$4,case when $5 then clock_timestamp() end)
    on conflict(id) do update set agent_key='staff-a',visit_date=$2,visit_time=$3,attended=$4,
    deleted_at=case when $5 then clock_timestamp() end`,[V,date,time,attended,deleted]);
  await reset(today,late);
  assert.equal(await write(owner,false,today,late),'too_early');
  assert.equal(await actual(),null);
  assert.equal(await write(owner,true,today,late),'saved');
  assert.equal(await actual(),true);
  await reset(today,early);
  assert.equal(await write(manager,false,today,early),'saved');
  assert.equal(await actual(),false);
  assert.equal(await write(owner,true,today,early),'changed');
  assert.equal(await write(owner,true,today,early,false),'saved');
  await reset(today,'Sunday 11:59 pm');
  assert.equal(await write(owner,false,today,'Sunday 11:59 pm'),'too_early');
  await reset(tomorrow,'09:00');
  assert.equal(await write(owner,true,tomorrow,'09:00'),'too_early');
  await reset(today,null);
  assert.equal(await write(owner,false,today,null),'too_early');
  await reset(yesterday,null);
  assert.equal(await write(owner,false,yesterday,null),'saved');
  await reset(yesterday,'09:00',null,true);
  assert.equal(await write(owner,true,yesterday,'09:00'),'unavailable');
  assert.equal(await actual(),null);
  await reset(yesterday,'09:00');
  for(const uid of [B,I,E]){
    await as(owner,uid);
    assert.equal(first(await owner.query('select count(*)::int from public.site_visits')),uid===E?1:0);
    assert.equal(await write(owner,true,yesterday,'09:00'),'unavailable');
    assert.equal(await actual(),null);
  }
  await owner.query('reset role'); await owner.query('set role anon');
  await assert.rejects(write(owner,true,yesterday,'09:00'),{code:'42501'});
  await as(owner,A);
  console.log('PASS timing, exact snapshot, RLS, privilege scope and unchanged legacy endpoint');

  // A reschedule wins the row lock after the browser has seen the old slot.
  await reset(today,early);
  await manager.query('begin');
  await manager.query('update public.site_visits set visit_time=$2 where id=$1',[V,late]);
  const stale = write(owner,false,today,early);
  await blocked(owner,manager);
  await manager.query('commit');
  assert.equal(await stale,'changed'); assert.equal(await actual(),null);
  assert.equal(await write(owner,false,today,late),'too_early');
  console.log('PASS simultaneous reschedule: stale save waited, then rejected without a write');

  await reset(today,early);
  await manager.query('begin');
  assert.equal(await write(manager,true,today,early),'saved');
  const competing = write(owner,false,today,early);
  await blocked(owner,manager);
  await manager.query('commit');
  assert.equal(await competing,'changed'); assert.equal(await actual(),true);
  console.log('PASS concurrent attendance decisions: the later stale request cannot overwrite the first');

  await reset(yesterday,'09:00');
  await manager.query('begin');
  await manager.query('update public.site_visits set deleted_at=clock_timestamp() where id=$1',[V]);
  const cancelled = write(owner,true,yesterday,'09:00');
  await blocked(owner,manager);
  await manager.query('commit');
  assert.equal(await cancelled,'unavailable'); assert.equal(await actual(),null);
  console.log('PASS simultaneous cancellation: no attendance update on the cancelled visit');
} finally {
  await Promise.all([admin.end(),owner.end(),manager.end()]);
}
