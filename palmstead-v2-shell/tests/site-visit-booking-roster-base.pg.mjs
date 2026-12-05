import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to an installed @electric-sql/pglite ESM entry point.');
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE));
const db=new PGlite();
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [A,B,M,I]=[1,2,3,4].map(uid);
const [V1,V2,V3,BAD,OTHER,OLD]=[11,12,13,14,15,16].map(uid);
const at=async actor=>db.query("select set_config('request.jwt.claim.sub',$1,false)",[actor]);
const rows=async (sql,params=[]) => (await db.query(sql,params)).rows;
const one=async (sql,params=[]) => (await rows(sql,params))[0];
const count=async (sql,params=[]) => Number(Object.values(await one(sql,params))[0]);
const denies=async (sql,params,code) => assert.rejects(db.query(sql,params),error=>error.code===code,sql);
const ap=async file=>db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
const range="'2099-01-01','2099-01-31'";
const cands='select visit_id,duty_date::text,site,slot_time from public.list_site_visit_roster_confirmation_candidates('+range+')';
const preview='select duty_date::text,site,slot_time,manager_name,status from public.list_site_visit_roster_preview('+range+')';
const confirm='select public.site_visit_confirm_roster_booking($1,$2,$3,$4)';
const projected='select duty_date::text,site_key,slot_time::text,state from public.site_visit_roster_slot_state order by duty_date,site_key,slot_time';
try {
 await db.exec(`
   create role anon; create role authenticated; create role service_role;
   create schema auth;
   create function auth.uid() returns uuid language sql stable as
   'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
   grant usage on schema auth to authenticated,anon,service_role;
   create table public.profiles(id uuid primary key, agent_key text, name text, active boolean, role text);
   create table public.site_visits(id uuid primary key, visit_date date, site text, visit_time text, deleted_at timestamptz,
     status text default 'Pending', name text, contact text);
   grant select,insert,update,delete on public.site_visits to authenticated;
 `);
 await ap('20261205150000_site_visit_manager_duties.sql');
 await db.query("insert into public.profiles values ($1,'a','A',true,'agent'),($2,'b','B',true,'agent'),($3,'m','M',true,'manager'),($4,'i','I',false,'manager')",[A,B,M,I]);
 await db.query('insert into public.site_visit_duty_managers(profile_id,assigned_by) values($1,$2)',[A,M]);
 await db.query(`insert into public.site_visit_manager_duties(id,duty_date,site,manager_id,manager_key,manager_name,status,created_by)
   values($1,'2099-01-08','Manual site',$2,'a','A','scheduled',$3)`,[uid(99),A,M]);
 await db.query("insert into public.site_visits(id,visit_date,site,visit_time) values($1,'2099-01-20','Legacy Site','10:00')",[OLD]);
 await ap('20261205195700_site_visit_booking_roster_base.sql');
 assert.equal(await count('select count(*) from public.site_visit_roster_slot_queue'),0);
 assert.equal(await count('select count(*) from public.site_visit_roster_slot_state'),0);
 assert.equal(await count('select count(*) from public.site_visit_roster_booking_marks'),0);
 const norm=await one(`select public.site_visit_roster_time('12:00 AM')::text midnight,
   public.site_visit_roster_time('12:00pm')::text noon,public.site_visit_roster_time(' 9:30 am ')::text usual,
   public.site_visit_roster_time('9-11am')::text range,public.site_visit_roster_time('25:00')::text invalid,
   public.site_visit_roster_time('9:00')::text twentyfour,public.site_visit_roster_time('9')::text ambiguous`);
 assert.deepEqual(norm,{midnight:'00:00:00',noon:'12:00:00',usual:'09:30:00',range:null,invalid:null,twentyfour:'09:00:00',ambiguous:null});
 await db.exec('set role authenticated'); await at(B);
 await db.query(`insert into public.site_visits(id,visit_date,site,visit_time,name,contact)
   values($1,'2099-01-12','  Palm  Site ','9:00 am','Synthetic Client One','0001'),
     ($2,'2099-01-12','Palm SITE','09:00','Synthetic Client Two','0002'),
     ($3,'2099-01-12','Palm Site','11:00 AM','Synthetic Client Three','0003'),
     ($4,'2099-01-12','Palm Site','9am–11am','Ambiguous','0004'),
     ($5,'2099-01-12','Other Site','09:00','Other outing','0005')`,[V1,V2,V3,BAD,OTHER]);
 await denies('select * from public.site_visit_roster_slot_queue',[],'42501');
 await denies('select * from public.site_visit_roster_booking_marks',[],'42501');
 await denies('select public.reconcile_site_visit_roster_slots()',[],'42501');
 await denies(cands,[],'42501'); await denies(preview,[],'42501');
 await at(A);
 assert.deepEqual(await rows(preview),[{duty_date:'2099-01-08',site:'Manual site',slot_time:null,manager_name:'A',status:'manual'}]);
 await denies(confirm,[V1,'2099-01-12','palm site','09:00'],'42501');
 await at(I); await denies(cands,[],'42501'); await denies(preview,[],'42501');
 await at(M);
 await denies('select * from public.list_site_visit_roster_preview($1,$2)',['2099-01-01','2101-01-01'],'22023');
 const before=await rows(cands);
 assert.deepEqual(before.map(r=>[r.visit_id,r.site,r.slot_time]),[[OTHER,'other site','09:00'],[V1,'palm site','09:00'],[V3,'palm site','11:00'],[OLD,'legacy site','10:00']]);
 assert.deepEqual(Object.keys(before[0]),['visit_id','duty_date','site','slot_time']);
 await denies(confirm,[V1,'2099-01-12','palm site','11:00'],'23514');
 await denies(confirm,[BAD,'2099-01-12','palm site','09:00'],'23514');
 await one(confirm,[V1,'2099-01-12','palm site','09:00']);
 await one(confirm,[V1,'2099-01-12','palm site','09:00']);
 assert.deepEqual((await rows(preview)).map(r=>[r.site,r.slot_time,r.status]),[['Manual site',null,'manual'],['palm site','09:00','confirmed']]);
 assert.deepEqual((await rows(cands)).map(r=>r.visit_id),[OTHER,V3,OLD]);
 await db.exec('reset role');
 assert.equal((await one('select issue from public.site_visit_roster_booking_review where visit_id=$1',[BAD])).issue,'unusable_time');
 assert.equal(await count("select count(*) from public.site_visit_roster_booking_events where kind='confirmed'"),1);
 await db.exec('set role service_role');
 assert.equal(await count('select public.reconcile_site_visit_roster_slots(1)'),1);
 assert.equal(await count('select public.reconcile_site_visit_roster_slots(500)'),2);
 assert.equal(await count('select public.reconcile_site_visit_roster_slots(500)'),0);
 await db.exec('reset role');
 assert.deepEqual((await rows(projected)).map(r=>[r.site_key,r.slot_time,r.state]),[
   ['other site','09:00:00','not_confirmed'],['palm site','09:00:00','confirmed'],['palm site','11:00:00','not_confirmed']]);
 await db.exec('set role authenticated'); await at(M);
 await db.query("update public.site_visits set site='PALM SITE',visit_time='09:00 AM' where id=$1",[V1]);
 assert.equal((await rows(preview)).filter(r=>r.status==='confirmed').length,1);
 await db.query("update public.site_visits set visit_date='2099-01-13',visit_time='10:15',status='Rescheduled' where id=$1",[V1]);
 assert.equal((await rows(preview)).filter(r=>r.status==='confirmed').length,0);
 await denies(confirm,[V1,'2099-01-12','palm site','09:00'],'23514');
 await db.query("update public.site_visits set visit_date='2099-01-12',visit_time='09:00' where id=$1",[V1]);
 assert.equal((await rows(preview)).filter(r=>r.status==='confirmed').length,0);
 await one(confirm,[V1,'2099-01-12','palm site','09:00']);
 await one(confirm,[V2,'2099-01-12','palm site','09:00']);
 await db.query('update public.site_visits set deleted_at=now() where id=$1',[V1]);
 assert.equal((await rows(preview)).filter(r=>r.status==='confirmed').length,1);
 await db.query("update public.site_visits set status='Cancelled' where id=$1",[V2]);
 assert.equal((await rows(preview)).filter(r=>r.status==='confirmed').length,0);
 await denies(confirm,[V2,'2099-01-12','palm site','09:00'],'23514');
 await db.query("update public.site_visits set visit_time='12:02pm' where id=$1",[BAD]);
 const fixed=(await rows(cands)).find(r=>r.visit_id===BAD);
 assert.equal(fixed.slot_time,'12:02');
 await one(confirm,[BAD,'2099-01-12','palm site','12:02']);
 await db.query('delete from public.site_visits where id=$1',[BAD]);
 assert.equal((await rows(preview)).filter(r=>r.status==='confirmed').length,0);
 await db.exec('reset role');
 assert.equal(await count("select count(*) from public.site_visit_roster_booking_events where kind='invalidated'"),4);
 assert.equal(await count('select count(*) from public.site_visit_roster_booking_review'),0);
 await db.exec('set role service_role');
 assert.equal(await count('select public.reconcile_site_visit_roster_slots()'),3);
 await db.exec('reset role');
 assert.equal(await count("select count(*) from public.site_visit_roster_slot_state where state='confirmed'"),0);
 assert.equal(await count('select count(*) from public.site_visit_manager_duties'),1);
 assert.equal(await count('select count(*) from public.site_visit_duty_events'),0);
 console.log('Booking roster fixture passed: empty install, exact grouping, explicit confirmation, reschedule/cancel/reopen, private scope, reconciliation, and unchanged manual ledger.');
} finally {
 await db.close();
}
