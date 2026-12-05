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
  create table public.site_visits(id uuid primary key,visit_date date,site text,attended boolean,deleted_at timestamptz,visit_time text);
  create table storage.buckets(id text primary key,public boolean);
  create table storage.objects(id uuid primary key,name text,bucket_id text,version text,updated_at timestamptz);
  insert into storage.buckets values('sve-reports',false);
 `);
 await ap('20261205150000_site_visit_manager_duties.sql');
 await ap('20261205170000_site_visit_duty_leave_conflicts.sql');
 await ap('20261205180000_site_visit_compensatory_leave.sql');
 await ap('20261205195500_site_visit_comp_report_evidence.sql');
 assert.equal((await one("select has_function_privilege('authenticated','public.site_visit_request_comp_leave(date,text)','EXECUTE') as can")).can,true);
 await ap('20261205213000_site_visit_comp_report_cutover.sql');
 await ap('20261205195600_site_visit_comp_leave_notice_queue.sql');
 await db.query("insert into public.profiles values ($1,'a','A',true,'agent'),($2,'b','B',true,'agent'),($3,'m','M',true,'manager')",[A,B,M]);
 await db.query('insert into public.site_visit_duty_managers(profile_id,assigned_by) values($1,$3),($2,$3)',[A,B,M]);
 async function createFixture(n,day,manager,key){
   const [d,r,s,o]=[n,n+1,n+2,n+3].map(uid);
   const path='day-reports/'+r+'/original.pdf';
   await db.query(`insert into public.site_visit_manager_duties(id,duty_date,site,manager_id,manager_key,manager_name,status,created_by,submitted_at,reviewed_by,reviewed_at)
     values($1,$2,'Palm Site',$3,$4,'Assignee','completed',$5,now(),$5,now())`,[d,day,manager,key,M]);
   await db.query("insert into public.site_visits values($1,$2,'Palm Site',true,null,'9:00 AM')",[s,day]);
   await db.query(`insert into public.sve_day_reports values($1,$2,'Palm Site',$3,'sent',now(),$4,$5)`,
    [r,day,key,path,JSON.stringify([{siteVisitId:s}])]);
   await db.query("insert into public.sve_report_links values($1,$2,$3)",[r,path,key]);
   await db.query("insert into storage.objects values($1,$2,'sve-reports','fixed-object-v1',now())",[o,path]);
   return {d,r,s,o,path,unit:(await one('select id from public.site_visit_comp_leave_units where duty_id=$1',[d])).id};
 }
 const first=await createFixture(10,'2020-07-04',A,'a');
 const second=await createFixture(20,'2020-07-05',A,'a');
 const outside=await createFixture(30,'2020-07-11',B,'b');
 const mixed=await createFixture(40,'2020-07-12',A,'a');
 await db.query("insert into public.site_visits values($1,'2020-07-12','Different Site',true,null,'9:00 AM')",[uid(199)]);
 const sameDay=await createFixture(50,'2020-07-19',A,'a');
 await db.query(`insert into public.site_visit_manager_duties(id,duty_date,site,manager_id,manager_key,manager_name,status,created_by)
   values($1,'2020-07-19','Different Site',$2,'b','B','scheduled',$3)`,[uid(999),B,M]);
 const differentTime=await createFixture(60,'2020-07-25',A,'a');
 await db.query("insert into public.site_visits values($1,'2020-07-25','Palm Site',true,null,'11:00 AM')",[uid(299)]);
 const current=(f)=>one('select public.site_visit_attest_comp_report($1,$2) as v',[f.d,f.r]).then(r=>r.v);
 await at(M);
 assert.equal(await count('select count(*) from public.list_site_visit_comp_attestation_candidates()'),3);
 await yes('select public.site_visit_attest_comp_report($1,$2)',[mixed.d,mixed.r],'23514');
 await yes('select public.site_visit_attest_comp_report($1,$2)',[sameDay.d,sameDay.r],'23514');
 await yes('select public.site_visit_attest_comp_report($1,$2)',[differentTime.d,differentTime.r],'23514');
 first.v=await current(first);second.v=await current(second);outside.v=await current(outside);
 assert.equal(await current(first),first.v);
 assert.equal(await count('select count(*) from public.list_site_visit_comp_attestation_candidates()'),0);
 await db.exec('set role authenticated');
 await at(A);
 await yes('select public.site_visit_attest_comp_report($1,$2)',[first.d,first.r],'42501');
 await yes('select storage_path from public.site_visit_comp_report_versions',[],'42501');
 await yes("select public.site_visit_request_comp_leave('2099-01-06','Test old submit')",[],'42501');
 assert.equal(await count('select count(*) from public.list_site_visit_comp_report_options()'),2);
 const request="select public.request_site_visit_comp_leave_with_reports('2099-01-06','Fictional leave test',$1,$2,$3,$4) id";
 const args=[first.unit,first.v,second.unit,second.v];
 await yes(request,[first.unit,first.v,first.unit,first.v],'22023');
 await yes(request,[first.unit,first.v,outside.unit,outside.v],'23514');
 await yes(request,[first.unit,second.v,second.unit,first.v],'23514');
 const created=(await one(request,args)).id;
 assert.equal(await count('select count(*) from public.list_site_visit_comp_report_options()'),0);
 assert.equal(await count('select count(*) from public.get_site_visit_comp_request_reports($1)',[created]),2);
 await yes("select public.site_visit_decide_report_backed_comp_leave($1,true,'Verify test')",[created],'42501');
 await at(B);
 await yes('select * from public.get_site_visit_comp_request_reports($1)',[created],'42501');
 await at(M);
 assert.equal(await count('select count(*) from public.get_site_visit_comp_request_reports($1)',[created]),2);
 await db.exec('reset role');
 await db.query("update storage.objects set version='mutated' where id=$1",[second.o]);
 await db.exec('set role authenticated');
 await yes("select public.site_visit_decide_comp_leave($1,true,'Test legacy bypass')",[created],'42501');
 await yes("select public.site_visit_decide_comp_leave_core($1,true,'Test private bypass')",[created],'42501');
 await yes("select public.site_visit_decide_report_backed_comp_leave($1,true,'Test stale evidence')",[created],'23514');
 assert.equal(await count("select count(*) from public.site_visit_comp_leave_units where request_id=$1 and used_at is not null",[created]),0);
 await yes('select * from public.get_site_visit_comp_request_reports($1)',[created],'23514');
 await db.exec('reset role');
 await db.query("update storage.objects set version='fixed-object-v1' where id=$1",[second.o]);
 await db.exec('set role authenticated');
 await one("select public.site_visit_decide_report_backed_comp_leave($1,true,'Verified reports')",[created]);
 assert.equal((await one('select status from public.site_visit_comp_leave_requests where id=$1',[created])).status,'approved');
 assert.equal(await count("select count(*) from public.site_visit_comp_leave_units where request_id=$1 and used_at is not null",[created]),2);
 await yes("select public.site_visit_decide_report_backed_comp_leave($1,true,'Repeat review')",[created],'42501');
 assert.equal(await count("select count(*) from public.site_visit_comp_leave_events where request_id=$1",[created]),2);
 await db.exec('reset role');
 const legacy=(await one("insert into public.site_visit_comp_leave_requests(manager_id,leave_date,reason) values($1,'2099-01-07','Legacy pending') returning id",[B])).id;
 assert.equal(await count('select count(*) from public.get_site_visit_comp_request_reports($1)',[legacy]),0);
 const outsideSecond=await createFixture(70,'2020-07-26',B,'b');
 await db.query('update public.site_visit_comp_leave_units set request_id=$1 where id in ($2,$3)',[legacy,outside.unit,outsideSecond.unit]);
 await db.exec('set role authenticated');
 await one("select public.site_visit_decide_comp_leave($1,true,'Verified legacy request')",[legacy]);
 assert.equal((await one('select status from public.site_visit_comp_leave_requests where id=$1',[legacy])).status,'approved');
 await db.exec('reset role');
 const notices=await db.query('select recipient_id,notice_kind,status from public.site_visit_comp_leave_notice_queue where request_id=$1 order by notice_kind',[created]);
 assert.deepEqual(notices.rows,[
   {recipient_id:A,notice_kind:'approved',status:'pending'},
   {recipient_id:M,notice_kind:'requested',status:'pending'},
 ]);
 assert.equal(await count('select count(*) from public.site_visit_comp_leave_notice_queue where request_id=$1',[legacy]),0);
 await db.exec('set role authenticated');
 await yes('select * from public.site_visit_comp_leave_notice_queue',[],'42501');
 await yes('select * from public.site_visit_comp_claim_leave_notices(4)',[],'42501');
 await db.exec('reset role');
 await db.exec('set role service_role');
 assert.equal(await count('select count(*) from public.site_visit_comp_claim_leave_notices(4)'),1);
 assert.equal(await count('select count(*) from public.site_visit_comp_claim_leave_notices(4)'),0);
 await db.exec('reset role');
 assert.equal(await count("select count(*) from public.site_visit_comp_leave_notice_queue where notice_kind='requested' and status='cancelled'"),1);
 await db.exec("update public.site_visit_comp_leave_notice_queue set claimed_at=now()-interval '11 minutes' where status='sending'");
 assert.equal(await count('select count(*) from public.site_visit_comp_claim_leave_notices(4)'),0);
 assert.equal(await count("select count(*) from public.site_visit_comp_leave_notice_queue where status='uncertain'"),1);
 console.log('Two deduplicated notification intents queued to exact recipients; no external dispatcher ran.');
 console.log('Report-backed leave fixture passed: authorization, sole outing, exact pairing, reservation, original object, legacy bypass, rollback, and exactly one approval.');
} finally {
 await db.close();
}
