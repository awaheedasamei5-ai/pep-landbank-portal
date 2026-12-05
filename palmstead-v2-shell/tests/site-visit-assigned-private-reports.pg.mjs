import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to an installed @electric-sql/pglite ESM entry point.');
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE));
const db = new PGlite();
const uid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const [assignee, colleague, manager, inactive] = [1, 2, 3, 4].map(uid);
const duty = uid(10);
const falseDuty = uid(20);
const multipleTimes = uid(30);
const multipleSites = uid(40);
const pending = uid(50);
const date = '2020-07-04';
const notes = 'The team covered the planned route and resolved two transport questions.';
async function rows(sql, params = []) { return (await db.query(sql, params)).rows; }
async function value(sql, params = []) { return Object.values((await rows(sql, params))[0])[0]; }
async function actor(id) { await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id]); }
async function deny(sql, params, code) { await assert.rejects(db.query(sql, params), (error) => error.code === code, sql); }
async function migration(file) { await db.exec(await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8')); }
const open = (id) => value('select public.site_visit_get_assigned_report($1)', [id]);
const save = (id, revision, summary) => value('select public.site_visit_save_assigned_report($1,$2,$3)', [id, revision, summary]);
const archive = (id, revision) => value('select public.site_visit_archive_assigned_report($1,$2)', [id, revision]);

try {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
    grant usage on schema auth to authenticated,anon;
    create table public.profiles(id uuid primary key, agent_key text, name text, active boolean, role text);
    create table public.site_visits(id uuid primary key,visit_date date,site text,attended boolean,deleted_at timestamptz,visit_time text,client_name text,client_phone text);
    create table public.site_visit_experience_invites(id uuid primary key,site_visit_id uuid,token text);
    create table public.site_visit_experience_submissions(id uuid primary key,invite_id uuid,overall_rating integer,created_at timestamptz,phone text,additional_comments text);
  `);
  await migration('20261205150000_site_visit_manager_duties.sql');
  await migration('20261205211000_site_visit_assigned_private_reports.sql');
  await db.query("insert into public.profiles values ($1,'a','A',true,'agent'),($2,'b','B',true,'agent'),($3,'m','M',true,'manager'),($4,'x','X',false,'manager')", [assignee,colleague,manager,inactive]);
  await db.query('insert into public.site_visit_duty_managers(profile_id,assigned_by) values($1,$3),($2,$3)', [assignee,colleague,manager]);
  async function addDuty(id, day, staff, site = 'Palm Site', state = 'submitted') {
    await db.query(`
      insert into public.site_visit_manager_duties(id,duty_date,site,manager_id,manager_key,manager_name,status,created_by,submitted_at)
      values($1,$2,$3,$4,'fictional','Fictional',$5,$6,now())
    `, [id,day,site,staff,state,manager]);
  }
  async function booking(n, day, attended, time = '9:00 AM', site = 'Palm Site', deleted = false) {
    await db.query("insert into public.site_visits values($1,$2,$3,$4,case when $5 then now() end,$6,'SECRET CLIENT','233123456789')",
      [uid(n),day,site,attended,deleted,time]);
  }
  async function feedback(n, visit, rating, created) {
    await db.query("insert into public.site_visit_experience_invites values($1,$2,'SECRET TOKEN')",[uid(n),uid(visit)]);
    await db.query("insert into public.site_visit_experience_submissions values($1,$2,$3,$4,'233123456789','SECRET COMMENTS')",
      [uid(n+400),uid(n),rating,created]);
  }
  await addDuty(duty,date,assignee);
  await booking(101,date,true);
  await booking(102,date,true);
  await booking(103,date,false);
  await booking(104,date,true,'11:00 AM','Unrelated site',true);
  await feedback(501,101,1,'2020-07-04T11:00:00Z');
  await feedback(502,101,5,'2020-07-04T11:30:00Z'); // newest linked answer chosen
  await feedback(503,103,2,'2020-07-04T11:45:00Z'); // no attendance: does not enter attendee feedback
  await feedback(504,104,2,'2020-07-04T11:55:00Z'); // cancelled departure: never enters cohort
  await addDuty(falseDuty,'2020-07-05',colleague);
  await booking(200,'2020-07-05',true);
  await feedback(505,200,3,'2020-07-05T11:55:00Z');
  await addDuty(multipleTimes,'2020-07-11',assignee);
  await booking(301,'2020-07-11',true);
  await booking(302,'2020-07-11',true,'11:00 AM');
  await addDuty(multipleSites,'2020-07-12',assignee);
  await booking(401,'2020-07-12',true);
  await booking(402,'2020-07-12',true,'9:00 AM','Different site');
  await addDuty(pending,'2020-07-18',assignee);
  await booking(601,'2020-07-18',true);
  await booking(602,'2020-07-18',null);
  await addDuty(uid(51),'2020-07-19',assignee);
  await addDuty(uid(52),'2020-07-19',colleague,'Different site');
  await booking(603,'2020-07-19',true);
  await addDuty(uid(53),'2020-07-26',assignee,'Palm Site','cancelled');
  await booking(604,'2020-07-26',true);
  await db.exec('set role authenticated');
  await actor(assignee);
  assert.deepEqual((await rows('select * from public.site_visit_list_assigned_reports()')).map((row) => row.duty_id).sort(), [duty,multipleTimes,multipleSites,pending,uid(51)].sort());
  const initial = await open(duty);
  assert.equal(initial.state,'draft');
  assert.equal(initial.revision,0);
  assert.deepEqual(initial.facts,{dutyId:duty, date, site:'Palm Site',visitTime:'9:00 AM',booked:3,attended:2,didNotAttend:1,unconfirmed:0,feedbackReceived:1,feedbackMissing:1,rated:1,averageRating:5});
  assert.doesNotMatch(JSON.stringify(initial),/SECRET|233123456789|source_booking_ids|000000000101/);
  await deny('select * from public.site_visit_assigned_private_reports', [], '42501');
  await deny('select public.site_visit_assigned_report_cohort($1)',[duty],'42501');
  await deny('select public.site_visit_get_assigned_report($1)',[falseDuty],'42501');
  await deny('select public.site_visit_get_assigned_report($1)',[multipleTimes],'23514');
  await deny('select public.site_visit_get_assigned_report($1)',[multipleSites],'23514');
  await deny('select public.site_visit_get_assigned_report($1)',[uid(51)],'23514');
  await deny('select public.site_visit_get_assigned_report($1)',[uid(53)],'23514');
  await deny('select public.site_visit_archive_assigned_report($1,0)',[duty],'23514');
  const draft = await save(duty,0,notes);
  assert.equal(draft.revision,1);
  assert.equal(draft.summary,notes);
  await deny('select public.site_visit_save_assigned_report($1,0,$2)',[duty,notes],'40001');
  await save(pending,0,notes);
  await deny('select public.site_visit_archive_assigned_report($1,1)',[pending],'23514');
  await actor(manager);
  await deny('select public.site_visit_get_assigned_report($1)',[duty],'42501');
  await deny('select public.site_visit_save_assigned_report($1,1,$2)',[duty,notes],'42501');
  await deny('select public.site_visit_archive_assigned_report($1,1)',[duty],'42501');
  assert.equal((await rows('select * from public.site_visit_list_assigned_reports()')).length,0);
  await actor(assignee);
  await deny('select public.site_visit_archive_assigned_report($1,0)',[duty],'40001');
  const archived = await archive(duty,1);
  assert.equal(archived.state,'archived');
  assert.equal(archived.revision,2);
  assert.ok(archived.archiveId);
  assert.equal((await archive(duty,1)).archiveId,archived.archiveId);
  await deny('select public.site_visit_save_assigned_report($1,2,$2)',[duty,notes],'23514');
  await actor(colleague);
  await deny('select public.site_visit_get_assigned_report($1)',[duty],'42501');
  await actor(inactive);
  await deny('select public.site_visit_get_assigned_report($1)',[duty],'42501');
  await actor(manager);
  assert.deepEqual(await open(duty),archived);
  assert.equal((await rows('select * from public.site_visit_list_assigned_reports()')).length,1);
  await db.exec('reset role');
  await db.query("update public.site_visits set attended=false where id=$1",[uid(101)]);
  await db.query("update public.site_visit_experience_submissions set overall_rating=1");
  const source = await value('select source_booking_ids from public.site_visit_assigned_private_reports where duty_id=$1',[duty]);
  assert.deepEqual(source,[uid(101),uid(102),uid(103)]);
  assert.equal(await value('select status from public.site_visit_manager_duties where id=$1',[duty]),'submitted');
  assert.equal(await value('select count(*)::int from public.site_visit_duty_events'),0);
  await db.exec('set role authenticated');
  await actor(manager);
  assert.deepEqual(await open(duty),archived); // immutable facts despite later booking and feedback edits
  await db.exec('set role anon');
  await deny('select public.site_visit_get_assigned_report($1)',[duty],'42501');
  console.log('PASS: authorized exact outing, private and immutable archive, distinct survey coverage, ambiguity gates, missing attendance, optimistic revision, independent Management read and no workflow side effects.');
} finally {
  await db.close();
}
