import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE));
const db = new PGlite();
const uuid = (id) => '20000000-0000-4000-8000-'+String(id).padStart(12,'0');
const [a,b,m,inactive] = [1,2,3,4].map(uuid);
const auth = (id)=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
const run = async (from,to,key=null)=>(await db.query('select * from public.attendance_site_visit_leave_dates($1,$2,$3)',[from,to,key])).rows;
const migrate = async (path)=>db.exec(await readFile(new URL('../supabase/migrations/'+path,import.meta.url),'utf8'));
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as 'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    create table public.profiles(id uuid primary key,agent_key text,name text,active boolean,role text);
    create table public.leave_holidays(holiday_date date primary key);
    create table public.leave_requests(agent_key text,status text,dates jsonb);
  `);
  await migrate('20261205150000_site_visit_manager_duties.sql');
  await migrate('20261205170000_site_visit_duty_leave_conflicts.sql');
  await migrate('20261205180000_site_visit_compensatory_leave.sql');
  await migrate('20261205233000_attendance_site_visit_leave_dates.sql');
  await db.query("insert into public.profiles values($1,'alpha','Fictional A',true,'agent'),($2,'beta','Fictional B',true,'agent'),($3,'review','Fictional Supervisor',true,'manager'),($4,'former','Fictional Former',false,'manager')",[a,b,m,inactive]);
  await db.query(`insert into public.site_visit_comp_leave_requests(manager_id,leave_date,reason,status,decided_at,decided_by) values
    ($1,'2026-12-07','private reason 1','approved',now(),$3),
    ($2,'2026-12-07','private reason 2','approved',now(),$3),
    ($1,'2026-12-08','private reason 3','pending',null,null),
    ($1,'2026-12-09','private reason 4','declined',now(),$3),
    ($1,'2026-12-10','private reason 5','cancelled',null,null),
    ($1,'2026-11-09','private reason 6','approved',now(),$3)`,[a,b,m]);
  await db.exec('set role authenticated');
  await auth(a);
  assert.deepEqual(await run('2026-12-01','2026-12-31'),[{staff_id:a,staff_key:'alpha',staff_name:'Fictional A',leave_date:new Date('2026-12-07')}]);
  assert.deepEqual(await run('2026-12-01','2026-12-31','beta'),[]);
  await auth(b);
  assert.deepEqual((await run('2026-12-07','2026-12-07')).map(x=>x.staff_id),[b]);
  await auth(m);
  assert.deepEqual((await run('2026-12-01','2026-12-31')).map(x=>x.staff_id),[a,b]);
  assert.deepEqual((await run('2026-12-01','2026-12-31','beta')).map(x=>x.staff_id),[b]);
  await assert.rejects(run('2025-01-01','2026-12-31'),{code:'22023'});
  await assert.rejects(run('2026-12-30','2026-12-01'),{code:'22023'});
  await assert.rejects(run('-infinity','2026-12-01'),{code:'22023'});
  await auth(inactive);
  await assert.rejects(run('2026-12-01','2026-12-31'),{code:'42501'});
  await db.exec('reset role; set role anon');
  await assert.rejects(run('2026-12-01','2026-12-31'),{code:'42501'});
  await db.exec('reset role');
  assert.equal((await db.query('select count(*)::integer as n from public.leave_requests')).rows[0].n,0);
  console.log('Approved-only/minimal date read, active self or Management, filters and no annual-leave write: passed.');
} finally { await db.close(); }
