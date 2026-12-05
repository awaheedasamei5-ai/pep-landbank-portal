import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to an installed @electric-sql/pglite ESM entry point.');
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE));
const db=new PGlite();
const uid=(n)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [A,B,M,F]=[1,2,3,4].map(uid);
const day='2020-08-15';
const one=async(sql,params=[])=>Object.values((await db.query(sql,params)).rows[0])[0];
const actor=async(id)=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
const deny=async(sql,params,code)=>assert.rejects(db.query(sql,params),(error)=>error.code===code);
const notes='The fictional outing ended safely and all marked attendees were accounted for.';
const open=(id)=>one('select public.site_visit_get_assigned_report($1)',[id]);
const save=(id)=>one('select public.site_visit_save_assigned_report($1,0,$2)',[id,notes]);
const archive=(id)=>one('select public.site_visit_archive_assigned_report($1,1)',[id]);
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    grant usage on schema auth to authenticated,anon;
    create table public.profiles(id uuid primary key, agent_key text, name text, active boolean, role text);
    create table public.leave_requests(agent_key text,status text,dates jsonb);
    create table public.leave_holidays(holiday_date date primary key);
    create table public.site_visit_comp_leave_requests(manager_id uuid,leave_date date,status text);
    create table public.site_visits(id uuid primary key,visit_date date,site text,attended boolean,deleted_at timestamptz,visit_time text,status text);
    create table public.site_visit_experience_invites(id uuid primary key,site_visit_id uuid,token text);
    create table public.site_visit_experience_submissions(id uuid primary key,invite_id uuid,overall_rating integer,created_at timestamptz);
  `);
  for (const name of [
    '20261205150000_site_visit_manager_duties.sql',
    '20261205195700_site_visit_booking_roster_base.sql',
    '20261205201500_site_visit_automatic_duty_assignment.sql',
    '20261205211000_site_visit_assigned_private_reports.sql',
    '20261205211500_site_visit_assigned_report_exact_slot.sql',
  ]) {
    await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'));
  }
  await db.query("insert into public.profiles values($1,'a','A',true,'agent'),($2,'b','B',true,'agent'),($3,'m','M',true,'manager'),($4,'f','F',true,'agent')",[A,B,M,F]);
  await db.query("insert into public.site_visit_duty_managers(profile_id,assigned_by) values ($1,$3),($2,$3),($4,$3)",[A,B,M,F]);

  async function autoDuty(n,person,site,slot,released=false) {
    await db.query(`insert into public.site_visit_manager_duties(id,duty_date,site,manager_id,manager_key,manager_name,status,assignment_source,submitted_at)
      values($1,$2,$3,$4,'fixture','Fixture','submitted','automatic',now())`,[uid(n),day,site,person]);
    await db.query(`insert into public.site_visit_automatic_duty_slots(duty_id,duty_date,site_key,slot_time,released_at)
      values($1,$2,public.site_visit_roster_site($3),$4,case when $5 then now() end)`,[uid(n),day,site,slot,released]);
  }
  async function book(n,site,time,rating,marked=true,attended=true,date=day) {
    await db.query("insert into public.site_visits values($1,$2,$3,$4,null,$5,'Pending')",[uid(n),date,site,attended,time]);
    await db.query("insert into public.site_visit_experience_invites values($1,$2,'TOKEN')",[uid(n+1000),uid(n)]);
    await db.query("insert into public.site_visit_experience_submissions values($1,$2,$3,now())",[uid(n+2000),uid(n+1000),rating]);
    if (marked) await db.query(`insert into public.site_visit_roster_booking_marks(visit_id,duty_date,site_key,slot_time,confirmed_by)
      values($1,$2,public.site_visit_roster_site($3),public.site_visit_roster_time($4),$5)`,[uid(n),date,site,time,M]);
  }
  await autoDuty(10,A,'Palm   Site','09:00');
  await autoDuty(20,B,'Palm Site','14:00');
  await autoDuty(30,F,'Different Site','09:00',true);
  await autoDuty(40,A,'Other Site','10:00');
  await book(101,'PALM  SITE','9:00 AM',4);
  await book(102,'Palm Site','09:00',5);
  await book(103,'Palm Site','9:00am',1,false);
  await book(104,'Palm Site','09:00',1,true,false);
  await book(105,'Palm Site','09:00',1);
  await db.query("update public.site_visits set deleted_at=now() where id=$1",[uid(105)]);
  await book(106,'Palm Site','09:00',1);
  await db.query("update public.site_visits set status='Cancelled' where id=$1",[uid(106)]);
  await book(201,'Palm Site','2:00 PM',1);
  await book(301,'Different Site','09:00',2);
  await book(401,'Other Site','10:00',3);
  await db.query("update public.site_visits set visit_time='11:00' where id=$1",[uid(401)]);
  await db.query("update public.site_visits set visit_time='10:00' where id=$1",[uid(401)]); // old confirmation must not resurrect
  await db.query(`insert into public.site_visit_manager_duties(id,duty_date,site,manager_id,manager_key,manager_name,status,created_by,submitted_at)
    values($1,'2020-08-16','Palm Site',$2,'fixture','Fixture','submitted',$3,now())`,[uid(50),A,M]);
  await book(501,'Palm Site','09:00',4,true,true,'2020-08-16');

  await db.exec('set role authenticated');
  await actor(A);
  const first=await open(uid(10));
  assert.deepEqual(first.facts,{dutyId:uid(10),date:day,site:'Palm   Site',visitTime:'09:00',
    booked:3,attended:2,didNotAttend:1,unconfirmed:0,feedbackReceived:2,feedbackMissing:0,rated:2,averageRating:4.5});
  await deny('select public.site_visit_get_assigned_report($1)',[uid(20)],'42501');
  await deny('select public.site_visit_get_assigned_report($1)',[uid(40)],'23514');
  assert.equal((await open(uid(50))).facts.averageRating,4);
  await save(uid(10));
  const report=await archive(uid(10));
  assert.equal(report.state,'archived');
  await actor(B);
  assert.deepEqual((await open(uid(20))).facts,{dutyId:uid(20),date:day,site:'Palm Site',visitTime:'14:00',
    booked:1,attended:1,didNotAttend:0,unconfirmed:0,feedbackReceived:1,feedbackMissing:0,rated:1,averageRating:1});
  await deny('select public.site_visit_get_assigned_report($1)',[uid(10)],'42501');
  await actor(F);
  await deny('select public.site_visit_get_assigned_report($1)',[uid(30)],'23514');
  await db.exec('reset role');
  assert.deepEqual(await one('select source_booking_ids from public.site_visit_assigned_private_reports where duty_id=$1',[uid(10)]),[101,102,104].map(uid));
  assert.equal(await one("select count(*)::int from public.site_visit_auto_duty_notice_queue"),0);
  console.log('PASS: exact verified automatic booking IDs, mixed same-day slots kept separate, normalized source dates/sites/times, old marks/cancelled/no-show survey exclusion, manual fallback, private archive and no notifications.');
} finally {
  await db.close();
}
