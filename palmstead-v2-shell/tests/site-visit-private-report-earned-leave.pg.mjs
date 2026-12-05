import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to an installed @electric-sql/pglite ESM entry point.');
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE));
const db=new PGlite();
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [A,B,M]=[1,2,3].map(uid);
const at=async who=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[who]);
const one=async (sql,params=[]) => (await db.query(sql,params)).rows[0];
const count=async (sql,params=[]) => Number(Object.values(await one(sql,params))[0]);
const yes=async (sql,params,code) => assert.rejects(db.query(sql,params),error=>error.code===code,sql);
const ap=async file=>db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
try {
 await db.exec(`
  create role anon; create role authenticated; create role service_role;
  create schema auth; create schema storage;
  create function auth.uid() returns uuid language sql stable as
   'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
  grant usage on schema auth to authenticated,anon;
  create table public.profiles(id uuid primary key, agent_key text, name text, active boolean, role text);
  create table public.leave_holidays(holiday_date date primary key);
  create table public.leave_requests(agent_key text,status text,dates jsonb);
  create table public.sve_day_reports(id uuid primary key, visit_date date unique, site text, prepared_by text,
   status text, sent_at timestamptz, report_pdf_path text, entries jsonb);
  create table public.sve_report_links(day_report_id uuid,storage_path text,created_by text);
  create table public.site_visits(id uuid primary key,visit_date date,site text,attended boolean,deleted_at timestamptz,visit_time text,status text default 'Pending');
  create table public.site_visit_experience_invites(id uuid primary key,site_visit_id uuid);
  create table public.site_visit_experience_submissions(id uuid primary key,invite_id uuid,overall_rating int,created_at timestamptz);
  create table storage.buckets(id text primary key,public boolean);
  create table storage.objects(id uuid primary key,name text,bucket_id text,version text,updated_at timestamptz);
  insert into storage.buckets values('sve-reports',false);
 `);
 await ap('20261205150000_site_visit_manager_duties.sql');
 await ap('20261205170000_site_visit_duty_leave_conflicts.sql');
 await ap('20261205180000_site_visit_compensatory_leave.sql');
 await ap('20261205195500_site_visit_comp_report_evidence.sql');
 await ap('20261205195600_site_visit_comp_leave_notice_queue.sql');
 await db.query("insert into public.profiles values ($1,'a','A',true,'agent'),($2,'b','B',true,'agent'),($3,'m','M',true,'manager')",[A,B,M]);
 await db.query('insert into public.site_visit_duty_managers(profile_id,assigned_by) values($1,$3),($2,$3)',[A,B,M]);
 await ap('20261205195700_site_visit_booking_roster_base.sql');
 await ap('20261205201500_site_visit_automatic_duty_assignment.sql');
 await ap('20261205211000_site_visit_assigned_private_reports.sql');
 await ap('20261205212000_site_visit_private_reports_for_earned_leave.sql');
 async function archived(n,day){
   const [d,s,i,r]=[n,n+1,n+2,n+3].map(uid);
   await db.query(`insert into public.site_visit_manager_duties(id,duty_date,site,manager_id,manager_key,manager_name,status,created_by,submitted_at,reviewed_by,reviewed_at)
     values($1,$2,'Palm Site',$3,'a','Assignee','completed',$4,now(),$4,now())`,[d,day,A,M]);
   await db.query("insert into public.site_visits(id,visit_date,site,attended,deleted_at,visit_time) values($1,$2,'Palm Site',true,null,'09:00')",[s,day]);
   await db.query("insert into public.site_visit_experience_invites values($1,$2)",[i,s]);
   await db.query("insert into public.site_visit_experience_submissions values($1,$2,5,now())",[r,i]);
   await db.exec('set role authenticated'); await at(A);
   const draft=(await one("select public.site_visit_save_assigned_report($1,0,'The attendees toured the site and gave favorable feedback.') report",[d])).report;
   assert.equal(draft.facts.feedbackReceived,1);
   const archive=(await one("select public.site_visit_archive_assigned_report($1,1) report",[d])).report;
   assert.equal(archive.state,'archived');
   await db.exec('reset role');
   const evidence=await one("select id from public.site_visit_comp_report_versions where private_archive_id=$1",[archive.archiveId]);
   const unit=await one("select id from public.site_visit_comp_leave_units where duty_id=$1",[d]);
   return {d,archiveId:archive.archiveId,version:evidence.id,unit:unit.id};
 }
 const first=await archived(10,'2020-07-04'); const second=await archived(20,'2020-07-12');
 await yes("update public.site_visit_assigned_private_reports set summary='Changed report should not be allowed' where duty_id=$1",[first.d],'23514');
 await db.exec('set role authenticated'); await at(A);
 assert.equal(await count("select count(*) from public.list_site_visit_comp_report_options()"),2);
 const request=(await one("select public.request_site_visit_comp_leave_with_reports('2099-01-06','Fixture requested leave',$1,$2,$3,$4) id",[first.unit,first.version,second.unit,second.version])).id;
 const reports=(await db.query("select * from public.get_site_visit_comp_request_reports($1)",[request])).rows;
 assert.deepEqual(reports.map(row=>[row.private_duty_id,row.private_archive_id,row.storage_path]),[
   [first.d,first.archiveId,null],[second.d,second.archiveId,null]
 ]);
 await at(B); await yes("select * from public.get_site_visit_comp_request_reports($1)",[request],'42501');
 await at(M);
 assert.equal(await count("select count(*) from public.get_site_visit_comp_request_reports($1)",[request]),2);
 await one("select public.site_visit_decide_report_backed_comp_leave($1,true,'Private reports verified')",[request]);
 assert.equal(await count("select count(*) from public.site_visit_comp_leave_units where request_id=$1 and used_at is not null",[request]),2);
 await db.exec('reset role');
 assert.equal(await count("select count(*) from public.site_visit_comp_leave_notice_queue where request_id=$1",[request]),2);
 await ap('20261205230000_site_visit_sms_launch_cutoff.sql');
 await db.query("update public.site_visit_comp_leave_notice_queue set created_at=now()-interval '2 days' where notice_kind='approved'");
 await db.exec('set role service_role');
 await yes("select * from public.site_visit_comp_claim_leave_notices(4)",[],'42501');
 assert.equal(await count("select count(*) from public.site_visit_comp_claim_leave_notices_since(null,4)"),0);
 assert.equal(await count("select count(*) from public.site_visit_comp_claim_leave_notices_since(now()-interval '1 day',4)"),0);
 await db.exec('reset role');
 await db.query("update public.site_visit_comp_leave_notice_queue set created_at=now() where notice_kind='approved'");
 await db.query("update public.site_visit_comp_leave_requests set leave_date='2000-01-01'");
 await db.exec('set role service_role');
 assert.equal(await count("select count(*) from public.site_visit_comp_claim_leave_notices_since(now()-interval '1 day',4)"),0);
 await db.exec('reset role');
 await db.query("update public.site_visit_comp_leave_requests set leave_date='2099-01-06'");
 await db.exec('set role service_role');
 assert.equal(await count("select count(*) from public.site_visit_comp_claim_leave_notices_since(now()-interval '1 day',4)"),1);
 assert.equal(await count("select count(*) from public.site_visit_comp_claim_leave_notices_since(now()-interval '1 day',4)"),0);
 console.log('SMS launch cutoff, expired leave rejection, and single claim passed.');
 console.log('Private reports → exact evidence → Management approval: isolated end-to-end fixture passed.');
} finally {
 await db.close();
}
