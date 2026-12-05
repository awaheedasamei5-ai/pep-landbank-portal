import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to an installed @electric-sql/pglite ESM entry point.');
const {PGlite} = await import(pathToFileURL(process.env.PGLITE_MODULE));
const db = new PGlite();
const uid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12,'0');
const [A,B,M,revoked] = [1,2,3,4].map(uid);
const day = '2020-08-15';
const rows = async (sql, params=[]) => (await db.query(sql,params)).rows;
const one = async (sql, params=[]) => Object.values((await rows(sql,params))[0])[0];
const actor = async (id) => db.query("select set_config('request.jwt.claim.sub',$1,false)",[id]);
const deny = async (sql,params,code) => assert.rejects(db.query(sql,params),(error)=>error.code===code);
const fetch = (n) => rows('select * from public.site_visit_get_assigned_draft_feedback($1)', [uid(n)]);
const privateRead = 'select * from public.site_visit_get_assigned_draft_feedback($1)';
const notes = 'We completed the outing and made a separate transport recommendation.';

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
    create table public.site_visit_experience_invites(id uuid primary key,site_visit_id uuid,token text,client_name text,client_contact text);
    create table public.site_visit_experience_submissions(
      id uuid primary key, invite_id uuid, full_name text, phone text, journey_rating text, relationship_rating integer,
      handling_feedback text, site_description_rating text, below_expectation_reason text, overall_rating integer,
      improvement_suggestions text, additional_comments text, created_at timestamptz
    );
  `);
  for (const name of [
    '20261205150000_site_visit_manager_duties.sql',
    '20261205195700_site_visit_booking_roster_base.sql',
    '20261205201500_site_visit_automatic_duty_assignment.sql',
    '20261205211000_site_visit_assigned_private_reports.sql',
    '20261205211500_site_visit_assigned_report_exact_slot.sql',
    '20261205214500_site_visit_assigned_draft_feedback.sql',
  ]) await db.exec(await readFile(new URL('../supabase/migrations/'+name,import.meta.url),'utf8'));
  await db.query("insert into public.profiles values($1,'a','A',true,'agent'),($2,'b','B',true,'agent'),($3,'m','M',true,'manager'),($4,'r','R',true,'agent')",[A,B,M,revoked]);
  await db.query("insert into public.site_visit_duty_managers(profile_id,assigned_by,active) values($1,$3,true),($2,$3,true),($4,$3,false)",[A,B,M,revoked]);
  async function automatic(n, who, time, site='Palm Site') {
    await db.query(`insert into public.site_visit_manager_duties(id,duty_date,site,manager_id,manager_key,manager_name,status,assignment_source,submitted_at)
      values($1,$2,$3,$4,'fixture','Fixture','submitted','automatic',now())`, [uid(n),day,site,who]);
    await db.query(`insert into public.site_visit_automatic_duty_slots(duty_id,duty_date,site_key,slot_time)
      values($1,$2,public.site_visit_roster_site($3),public.site_visit_roster_time($4))`,[uid(n),day,site,time]);
  }
  async function visit(n,time,{attended=true,confirmed=true,site='Palm Site',date=day}={}) {
    await db.query("insert into public.site_visits values($1,$2,$3,$4,null,$5,'Pending')",[uid(n),date,site,attended,time]);
    if (confirmed) await db.query(`insert into public.site_visit_roster_booking_marks(visit_id,duty_date,site_key,slot_time,confirmed_by)
      values($1,$2,public.site_visit_roster_site($3),public.site_visit_roster_time($4),$5)`,[uid(n),date,site,time,M]);
  }
  async function feedback(n, booking, comment, created='2020-08-15T18:00:00Z', journey='Good') {
    await db.query("insert into public.site_visit_experience_invites values($1,$2,'RAW_TOKEN_DO_NOT_INCLUDE','Alice Known','020-111-1234')",[uid(n),uid(booking)]);
    await db.query(`insert into public.site_visit_experience_submissions values(
      $1,$2,'Alice Known Jr','+233 20 111 1234',$3,4,'The directions helped.',
      'Met expectations','Signage near the junction was useful.',5,$4,'DO NOT EXPOSE ADDITIONAL COMMENTS',$5
    )`,[uid(n+1000),uid(n),journey,comment,created]);
  }
  await automatic(10,A,'09:00');
  await automatic(20,B,'14:00');
  await automatic(30,revoked,'10:00','Other Site');
  await visit(101,'09:00');
  await visit(102,'9:00 AM');
  await visit(103,'09:00',{confirmed:false});
  await visit(104,'09:00',{attended:false});
  await visit(105,'09:00');
  await visit(106,'09:00'); // good booking, no responses
  await visit(201,'14:00');
  await visit(301,'10:00',{site:'Other Site'});
  await feedback(501,101,'STALE OLD RESPONSE','2020-08-15T10:00:00Z');
  await feedback(502,101,'The van needed an earlier pickup. Ask alice known jr on +233 (20) 777-9876 or at PRIVATE@example.test.');
  await feedback(503,102,'Shade at the waiting area would help.','2020-08-15T17:00:00Z','SPOOFED CASE raw identity');
  await feedback(504,103,'UNCONFIRMED BOOKING MUST NOT LEAK');
  await feedback(505,104,'NO-SHOW RESPONSE MUST NOT LEAK');
  await feedback(506,105,'MOVED BOOKING MUST NOT LEAK');
  await feedback(507,201,'The afternoon group wanted a better signpost.');
  await feedback(508,301,'REVOKED ASSIGNMENT MUST NOT LEAK');
  await db.query("update public.site_visits set visit_time='11:00' where id=$1",[uid(105)]);
  await db.query("update public.site_visits set visit_time='09:00' where id=$1",[uid(105)]);
  await db.query(`insert into public.site_visit_manager_duties(id,duty_date,site,manager_id,manager_key,manager_name,status,created_by,submitted_at)
    values($1,'2020-08-16','Palm Site',$2,'fixture','Fixture','submitted',$3,now())`,[uid(40),A,M]);
  await visit(401,'09:00',{date:'2020-08-16'});
  await feedback(509,401,'LEGACY DATE INFERENCE MUST NOT LEAK');
  await db.exec('set role authenticated');
  await actor(A);
  const morning = await fetch(10);
  assert.equal(morning.length,2);
  assert.deepEqual(morning.map((row)=>row.response_number),[1,2]);
  assert.deepEqual(morning.map((row)=>row.overall_rating),[5,5]);
  assert.match(morning[0].improvement_suggestions,/earlier pickup/);
  assert.match(morning[0].improvement_suggestions,/private detail removed/);
  assert.equal(morning[1].improvement_suggestions,'Shade at the waiting area would help.');
  assert.equal(morning[1].journey_rating,null);
  assert.doesNotMatch(JSON.stringify(morning),/STALE|RAW_TOKEN|ADDITIONAL|UNCONFIRMED|NO-SHOW|MOVED BOOKING MUST|afternoon|spoofed|alice|known|PRIVATE@example|777|9876|visit_id|invite_id/i);
  await deny(privateRead,[uid(20)],'42501');
  await deny(privateRead,[uid(40)],'23514');
  await deny("select public.site_visit_redact_draft_feedback('secret',array['secret'])",[],'42501');
  const open = await one('select public.site_visit_get_assigned_report($1)',[uid(10)]);
  assert.equal(open.facts.feedbackReceived,2);
  assert.equal(open.facts.feedbackMissing,1);
  assert.doesNotMatch(JSON.stringify(open),/pickup|shade|handling_feedback|improvement_suggestions/i);
  await actor(B);
  const afternoon = await fetch(20);
  assert.equal(afternoon.length,1);
  assert.equal(afternoon[0].overall_rating,5);
  assert.match(afternoon[0].improvement_suggestions,/afternoon group/);
  await deny(privateRead,[uid(10)],'42501');
  await actor(revoked);
  await deny(privateRead,[uid(30)],'42501');
  await actor(M);
  await deny(privateRead,[uid(10)],'42501');
  await actor(A);
  assert.equal((await one('select public.site_visit_save_assigned_report($1,0,$2)',[uid(10),notes])).summary,notes);
  const archived = await one('select public.site_visit_archive_assigned_report($1,1)',[uid(10)]);
  assert.equal(archived.state,'archived');
  assert.equal(archived.summary,notes);
  assert.doesNotMatch(JSON.stringify(archived),/pickup|shade|handling_feedback|improvement_suggestions/i);
  await deny(privateRead,[uid(10)],'42501');
  await actor(M);
  assert.deepEqual(await one('select public.site_visit_get_assigned_report($1)',[uid(10)]),archived);
  await deny(privateRead,[uid(10)],'42501');
  await db.exec('set role anon');
  await deny(privateRead,[uid(10)],'42501');
  console.log('PASS: exact same-day feedback isolation despite identical ratings; only assigned active draft author; latest redacted comments; no unmatched bookings, identities, tokens, archival side effects or later Management exposure.');
} finally {
  await db.close();
}
