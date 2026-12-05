import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to an installed @electric-sql/pglite ESM entry point.');
const {PGlite}=await import(pathToFileURL(process.env.PGLITE_MODULE));
const db=new PGlite();
const uid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const [A,B,M,U,I]=[1,2,3,4,5].map(uid);
const rows=async (sql,params=[]) => (await db.query(sql,params)).rows;
const scalar=async (sql,params=[]) => Object.values((await rows(sql,params))[0])[0];
const at=id=>scalar("select set_config('request.jwt.claim.sub',$1,false)",[id]);
const ap=async file=>db.exec(await readFile(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
const forecast=(a,b)=>rows('select week_start::text,manager_name,state from public.list_site_visit_roster_forecast($1,$2)',[a,b]);
const add=(id,date)=>db.query("insert into public.site_visits(id,visit_date,site,visit_time) values($1,$2,'Fixture Place','9:00 AM')",[id,date]);
const expected=(date,manager='Fixture A',state='projected')=>({week_start:date,manager_name:manager,state});
try {
 await db.exec(`
   create role anon; create role authenticated; create role service_role;
   create schema auth; grant usage on schema auth to authenticated,anon,service_role;
   create function auth.uid() returns uuid language sql stable as
   'select nullif(current_setting(''request.jwt.claim.sub'',true),'''')::uuid';
   create table public.profiles(id uuid primary key,agent_key text,name text,active boolean,role text);
   create table public.site_visits(id uuid primary key,visit_date date,site text,visit_time text,
     deleted_at timestamptz,status text default 'Pending',attended boolean);
   create table public.leave_holidays(holiday_date date primary key);
   create table public.leave_requests(agent_key text,status text,dates jsonb);
 `);
 for(const file of [
   '20261205150000_site_visit_manager_duties.sql','20261205170000_site_visit_duty_leave_conflicts.sql',
   '20261205180000_site_visit_compensatory_leave.sql','20261205195700_site_visit_booking_roster_base.sql',
   '20261205201500_site_visit_automatic_duty_assignment.sql','20261205214000_site_visit_roster_forecast.sql']) await ap(file);
 await db.query("insert into public.profiles values($1,'a','Fixture A',true,'agent'),($2,'b','Fixture B',true,'agent'),($3,'m','Fixture Management',true,'manager'),($4,'u','No roster',true,'agent'),($5,'i','Inactive',false,'manager')",[A,B,M,U,I]);
 await db.query('insert into public.site_visit_duty_managers(profile_id,assigned_by) values($1,$3),($2,$3),($4,$3)',[A,B,M,I]);
 const day=n=>scalar("select (date_trunc('week',now() at time zone 'Africa/Accra')::date+$1::int)::text",[n]);
 const [past,first,firstWed,second,third,thirdThu,fourth,fourthThu,fifth,fifthFri,sixth,sixthSun,seventh,seventhWed,eighth,eighthSun,ninth,ninthWed,tenth]=await Promise.all([-14,7,9,14,21,24,28,31,35,39,42,48,49,51,56,62,63,65,70].map(day));
 await at(M);
 await add(uid(61),second); // a persisted legacy Pending booking never makes the week firm
 assert.deepEqual(await forecast(firstWed,second),[expected(first),expected(second)]);
 assert.deepEqual(await forecast(first,second),[expected(first),expected(second)]);
 assert.deepEqual(await forecast(past,past),[]);
 await assert.rejects(forecast('2099-01-01','2101-01-01'),{code:'22023'});
 await db.exec('set role authenticated');
 for(const user of [U,I]) { await at(user); await assert.rejects(forecast(first,second),{code:'42501'}); }
 await at(A); assert.deepEqual(await forecast(first,second),[expected(first),expected(second)]);
 await db.exec('set role anon');
 await assert.rejects(forecast(first,second),{code:'42501'});
 await db.exec('reset role'); await at(M);
 await db.query("insert into public.leave_requests values('a','approved',$1),('b','declined',$1)",[JSON.stringify([thirdThu])]);
 await db.query("insert into public.leave_requests values('a','planned',$1)",[JSON.stringify([fourthThu])]);
 await db.query("insert into public.site_visit_comp_leave_requests(manager_id,leave_date,reason,status,decided_at,decided_by) values($1,$2,'Approved fixture earned leave','approved',now(),$3)",[B,fourthThu,M]);
 assert.deepEqual(await forecast(third, fourth),[expected(third,'Fixture B'),expected(fourth,null,'needs_cover')]);
 await db.query(`insert into public.site_visit_manager_duties(duty_date,site,manager_id,manager_key,manager_name,created_by)
   values($1,'Manual fixture',$2,'b','Fixture B',$3)`,[fifthFri,B,M]);
 // Whole-week skip: a firm Friday just beyond the requested Wednesday
 // still belongs to that week and is not silently duplicated.
 assert.deepEqual(await forecast(fifth,await day(37)),[]);
 await db.query("insert into public.leave_requests values('a','approved',$1),('b','approved',$1)",[JSON.stringify([sixthSun])]);
 await add(uid(62),sixthSun);
 assert.equal(await scalar("select public.site_visit_confirm_and_roster_booking($1,$2,'Fixture Place','09:00')",[uid(62),sixthSun]),null);
 assert.deepEqual(await forecast(sixth,sixth),[]); // confirmed but no staff available
 await add(uid(63),seventhWed);
 const auto=await scalar("select public.site_visit_confirm_and_roster_booking($1,$2,'Fixture Place','09:00')",[uid(63),seventhWed]);
 assert.ok(auto);
 assert.deepEqual(await forecast(seventh,seventh),[]);
 await db.query("update public.site_visits set deleted_at=now() where id=$1",[uid(63)]);
 assert.deepEqual(await forecast(seventh,seventh),[expected(seventh)]); // ignore stale unstarted auto before worker
 await db.query(`insert into public.site_visit_manager_duties(duty_date,site,manager_id,manager_key,manager_name,created_by,status,submitted_at,reviewed_by,reviewed_at)
    values($1,'Historical fixture',$2,'a','Fixture A',$3,'completed',now(),$3,now())`,[past,A,M]);
 // A completed once and B has one firm future manual duty. The allocator
 // tiebreaks by oldest prior completed date (never completed sorts first).
 assert.deepEqual(await forecast(eighth,eighthSun),[expected(eighth,'Fixture B')]);
 await db.query("insert into public.site_visit_comp_leave_requests(manager_id,leave_date,reason) values($1,$2,'Pending fixture earned leave')",[B,ninthWed]);
 assert.deepEqual(await forecast(ninth,tenth),[expected(ninth),expected(tenth,'Fixture B')]);
 const counters="select (select count(*) from public.site_visit_manager_duties)+(select count(*) from public.site_visit_duty_events)+(select count(*) from public.site_visit_comp_leave_units)+(select count(*) from public.site_visit_auto_duty_notice_queue)+(select count(*) from public.site_visit_roster_slot_queue)";
 const before=await scalar(counters);
 assert.deepEqual(await forecast(third,tenth),await forecast(third,tenth));
 assert.equal(await scalar(counters),before);
 const newYear=await forecast('2098-12-31','2099-01-06');
 assert.equal(newYear.length,2);
 assert.ok(newYear.every(row=>Object.keys(row).join()==='week_start,manager_name,state'));
 await ap('20261205220000_site_visit_balanced_roster_forecast.sql');
 const rangeStart=await day(77), rangeEnd=await day(126), nextPage=await day(105);
 const longer=await forecast(rangeStart,rangeEnd);
 assert.equal(longer.length,8);
 assert.deepEqual([...new Set(longer.map(row=>row.manager_name))].sort(),['Fixture A','Fixture B']);
 for(let i=1;i<longer.length;i++) assert.notEqual(longer[i].manager_name,longer[i-1].manager_name);
 assert.deepEqual(await forecast(nextPage,rangeEnd),longer.slice(4));
 assert.deepEqual(await forecast(fourth,fourth),[expected(fourth,null,'needs_cover')]);
 assert.deepEqual(await forecast(fifth,fifth),[]);
 assert.deepEqual(await forecast(sixth,sixth),[]);
 assert.equal((await forecast(seventh,seventh)).length,1);
 assert.equal(await scalar(counters),before);
 await db.exec('set role authenticated'); await at(U);
 await assert.rejects(forecast(rangeStart,rangeEnd),{code:'42501'});
 console.log('Roster forecast passed: both managers rotate, subranges agree, leave and firm bookings respected, stale and empty weeks do not write real duties or consume actual turns.');
} finally {
 await db.close();
}
