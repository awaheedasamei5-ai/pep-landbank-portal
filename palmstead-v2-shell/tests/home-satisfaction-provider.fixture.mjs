import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
const [config,psql]=process.argv.slice(2);
const e=Object.fromEntries(readFileSync(config,"utf8").trim().split("\n").map(x=>x.split(/=(.*)/s).slice(0,2)));
const api=new URL(e.API_URL), db=new URL(e.DB_URL);
assert.equal(api.hostname,"127.0.0.1");
assert.equal(db.hostname,"127.0.0.1");
const headers=token=>({apikey:e.ANON_KEY,Authorization:"Bearer "+token,"Content-Type":"application/json"});
const sql=(input, vars=[])=>execFileSync(psql,[db.href,"-qAtX","-v","ON_ERROR_STOP=1",...vars],{input,encoding:"utf8"}).trim();
assert.equal(sql("select to_regclass('public.site_visits') is null"),"t");
async function actor(label){
 const email=`satisfaction-${label}-${crypto.randomUUID()}@example.invalid`,password="Synthetic-"+crypto.randomUUID();
 const newUser=await fetch(new URL("/auth/v1/admin/users",api),{method:"POST",headers:headers(e.SERVICE_ROLE_KEY),body:JSON.stringify({email,password,email_confirm:true})});
 assert.ok(newUser.ok);
 const user=await newUser.json();
 const signed=await fetch(new URL("/auth/v1/token?grant_type=password",api),{method:"POST",headers:headers(e.ANON_KEY),body:JSON.stringify({email,password})});
 assert.ok(signed.ok);
 return {id:user.id,token:(await signed.json()).access_token};
}
const company=await actor("manager"), alice=await actor("alice"), bob=await actor("bob"), disabled=await actor("disabled"), personalManager=await actor("personal-manager");
sql(`
create table public.fixture_people(id uuid primary key, role text, staff_key text, active boolean, all_visits boolean);
insert into public.fixture_people values
 (:'company','manager','manager',true,true),(:'alice','agent','alice',true,true),(:'bob','agent','bob',true,false),
 (:'disabled','agent','disabled',false,false),(:'personal_manager','manager','personal-manager',true,false);
create function public.my_role() returns text language sql stable security definer set search_path=pg_catalog,pg_temp as $$ select role from public.fixture_people where id=auth.uid() and active $$;
create function public.my_key() returns text language sql stable security definer set search_path=pg_catalog,pg_temp as $$ select staff_key from public.fixture_people where id=auth.uid() and active $$;
create function public.has_permission(wanted text) returns boolean language sql stable security definer set search_path=pg_catalog,pg_temp as $$ select wanted='site_visits.view_all' and all_visits from public.fixture_people where id=auth.uid() and active $$;
create table public.site_visits(id uuid primary key, agent_key text, deleted_at timestamptz);
create table public.site_visit_experience_invites(id uuid primary key, site_visit_id uuid, submitted_at timestamptz);
create table public.site_visit_experience_submissions(id uuid primary key, invite_id uuid, overall_rating integer, created_at timestamptz, client_name text);
grant select on public.site_visits,public.site_visit_experience_invites,public.site_visit_experience_submissions to authenticated;
alter table public.site_visits enable row level security;
alter table public.site_visit_experience_invites enable row level security;
alter table public.site_visit_experience_submissions enable row level security;
create policy own_or_all on public.site_visits for select to authenticated using (agent_key=public.my_key() or public.has_permission('site_visits.view_all'));
create policy staff on public.site_visit_experience_invites for select to authenticated using (nullif(public.my_key(),'') is not null);
create policy staff on public.site_visit_experience_submissions for select to authenticated using (nullif(public.my_key(),'') is not null);
with fixture as (
 select i, gen_random_uuid() vid, gen_random_uuid() inv from generate_series(1,15) i
), visits as (
 insert into public.site_visits select vid, case when i<=7 then 'alice' when i<=10 then 'bob' else 'personal-manager' end,
 case when i=7 then now() end from fixture returning id
), invites as (
 insert into public.site_visit_experience_invites select inv,vid,now() from fixture returning id
)
insert into public.site_visit_experience_submissions
select gen_random_uuid(),inv,case when i=6 then 6 when i<=4 then 5 when i=5 then 1 else 2 end,now()-interval '1 hour','Fiction only' from fixture;
insert into public.site_visit_experience_submissions
select gen_random_uuid(),i.id,1,now()-interval '2 hours','Older duplicate'
from public.site_visit_experience_invites i join public.site_visit_experience_submissions s on s.invite_id=i.id
where s.overall_rating=5 limit 1;
insert into public.site_visit_experience_submissions values (gen_random_uuid(),null,5,now(),'Unlinked fiction only');
`,["-v","company="+company.id,"-v","alice="+alice.id,"-v","bob="+bob.id,"-v","disabled="+disabled.id,"-v","personal_manager="+personalManager.id]);
sql(readFileSync(new URL("../docs/prototypes/home-satisfaction-v1.sql",import.meta.url),"utf8"));
sql("notify pgrst,'reload schema'");
await new Promise(resolve=>setTimeout(resolve,500));
const get=who=>fetch(new URL("/rest/v1/rpc/home_satisfaction_v1",api),{method:"POST",headers:headers(who?.token??e.ANON_KEY),body:"{}"});
const read=async who=>{const res=await get(who);assert.equal(res.ok,true);const data=await res.json();assert.deepEqual(Object.keys(data).sort(),["average","format","from","positivePercent","responses","scope","state","through"]);return data;};
const mine=await read(alice);
assert.deepEqual([mine.scope,mine.state,mine.responses,mine.average,mine.positivePercent],["mine","rated",5,4.2,80]);
const team=await read(company);
assert.deepEqual([team.scope,team.responses,team.positivePercent],["company",13,31]);
const low=await read(bob);
assert.deepEqual([low.state,low.responses,low.positivePercent],["insufficient",null,null]);
const restricted=await read(personalManager);
assert.deepEqual([restricted.scope,restricted.responses,restricted.positivePercent],["mine",5,0]);
assert.equal((await get(disabled)).ok,false);
assert.equal((await get(null)).ok,false);
console.log("PASS signed fixture: staff own only, manager company permitted, five-rating threshold, duplicates, invalid, deleted and unlinked exclusions, aggregate-only output");
