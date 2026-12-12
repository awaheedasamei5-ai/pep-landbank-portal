import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const [statusFile, psql] = process.argv.slice(2);
const env = Object.fromEntries(readFileSync(statusFile, 'utf8').trim().split('\n').map(line => line.split(/=(.*)/s).slice(0,2)));
const api = new URL(env.API_URL);
const db = new URL(env.DB_URL);
assert.equal(api.hostname,'127.0.0.1');
assert.equal(db.hostname,'127.0.0.1');
const authHeader = token => ({ apikey: env.ANON_KEY, authorization:'Bearer '+token, 'content-type':'application/json' });
const sql = (statement, vars = []) => execFileSync(psql, [db.href,'-X','-v','ON_ERROR_STOP=1','-qAt',...vars],
  { input:statement,encoding:'utf8',stdio:['pipe','pipe','pipe'] }).trim();

async function actor(key) {
  const email='finance-snapshot-'+key+'-'+crypto.randomUUID()+'@example.invalid';
  const password='Fixture-'+crypto.randomUUID();
  const made=await fetch(new URL('/auth/v1/admin/users',api),{method:'POST',headers:authHeader(env.SERVICE_ROLE_KEY),
    body:JSON.stringify({email,password,email_confirm:true})});
  assert.equal(made.ok,true);
  const u=await made.json();
  const logged=await fetch(new URL('/auth/v1/token?grant_type=password',api),{method:'POST',headers:authHeader(env.ANON_KEY),
    body:JSON.stringify({email,password})});
  assert.equal(logged.ok,true);
  return {id:u.id,token:(await logged.json()).access_token};
}
assert.equal(sql("select to_regclass('public.payments') is null;"),'t');
const manager=await actor('manager'), agent=await actor('agent'), inactive=await actor('inactive'), restricted=await actor('restricted');
sql(`
create table public.qa_finance_actors(id uuid primary key, role text, actor_key text, active boolean);
revoke all on public.qa_finance_actors from public, anon, authenticated, service_role;
insert into public.qa_finance_actors values (:'manager','manager','mgr',true),(:'agent','agent','staff-own',true),(:'inactive','agent','staff-other',false),(:'restricted','manager','restricted',true);
create function public.my_role() returns text language sql stable security definer set search_path=pg_catalog,pg_temp as $$ select role from public.qa_finance_actors where id=auth.uid() and active $$;
create function public.my_key() returns text language sql stable security definer set search_path=pg_catalog,pg_temp as $$ select actor_key from public.qa_finance_actors where id=auth.uid() and active $$;
create function public.has_permission(wanted text) returns boolean language sql stable as $$ select wanted='payments.view_all' and public.my_role()='manager' and public.my_key()='mgr' $$;
create table public.leads(id uuid primary key, name text);
create table public.payments(id uuid primary key,lead_id uuid,payment_date date,agent_key text,amount numeric,payment_method text,status text,client_name text);
create table public.expenses(id uuid primary key,expense_date date,category text,amount numeric,payment_method text,status text,logged_by_name text,logged_by text);
grant select on public.leads,public.payments,public.expenses to authenticated;
alter table public.payments enable row level security;
alter table public.expenses enable row level security;
create policy fixture_p on public.payments for select to authenticated using (public.my_role() = any(array['agent','manager']));
create policy fixture_e on public.expenses for select to authenticated using (public.my_role()='manager' or logged_by=public.my_key());
insert into public.payments select gen_random_uuid(),null,date '2026-12-05','staff-own',3,'cash','approved','Fiction' from generate_series(1,1001);
insert into public.payments values (gen_random_uuid(),null,'2026-12-06','staff-other',999,'cash','approved','Other Fiction');
insert into public.expenses values (gen_random_uuid(),'2026-12-05','Fixture',11,'cash','approved','Fiction','staff-own'),
 (gen_random_uuid(),'2026-12-06','Fixture',18,'cash','approved','Other Fiction','staff-other');
`,['-v','manager='+manager.id,'-v','agent='+agent.id,'-v','inactive='+inactive.id,'-v','restricted='+restricted.id]);
sql(readFileSync(new URL('../docs/prototypes/finance-ledger-snapshot-v1.sql',import.meta.url),'utf8'));
sql("notify pgrst, 'reload schema';");
await new Promise(resolve=>setTimeout(resolve,500));
const result = (who, kind, scope) => fetch(new URL('/rest/v1/rpc/finance_ledger_snapshot_v1',api),{
  method:'POST',headers:authHeader(who.token ?? env.ANON_KEY),
  body:JSON.stringify({p_kind:kind,p_scope:scope,p_from:'2026-12-01',p_to:'2026-12-31'}),
});
const staffResult=await result(agent,'payments','mine');
assert.equal(staffResult.ok,true);
const own=await staffResult.json();
assert.equal(own.rowCount,1001);
assert.equal(own.rows.length,1001);
assert.ok(own.rows.every(row=>row.agentKey==='staff-own'));
assert.equal(own.rows.reduce((sum,row)=>sum+row.amount,0),3003);
const mgr=await result(manager,'payments','company');
assert.equal(mgr.ok,true);
assert.equal((await mgr.json()).rowCount,1002);
const costs=await result(agent,'expenses','mine');
assert.equal(costs.ok,true);
assert.equal((await costs.json()).rowCount,1);
for(const [who,scope] of [[agent,'company'],[inactive,'mine'],[restricted,'company'],[{},'company']]) {
  const blocked=await result(who,'payments',scope);
  assert.ok(!blocked.ok);
}
console.log('PASS real local Auth and PostgREST: 1,001 exact own rows, Manager visibility, inactive/guest blocked');

// Exercise the transport at the row limit, not just a direct SQL invocation.
// Use short fictional names so this case reaches the row limit first.
sql("insert into public.payments select gen_random_uuid(),null,date '2026-12-05','staff-own',3,'cash','approved','Fiction' from generate_series(1002,12000);");
const started=performance.now();
const max=await result(agent,'payments','mine');
assert.equal(max.ok,true);
const wire=await max.text();
const maxPayload=JSON.parse(wire);
assert.equal(maxPayload.rowCount,12000);
assert.equal(maxPayload.rows.length,12000);
assert.ok(maxPayload.rows.every(row=>row.agentKey==='staff-own'));
console.log(`PASS capped 12,000-row local gateway response (${Buffer.byteLength(wire)} bytes; ${Math.round(performance.now()-started)} ms on loopback)`);
const over=await result(manager,'payments','company');
assert.equal(over.ok,false);
assert.equal((await over.json()).code,'54000');

// Exercise the independent byte limit with fewer rows. A shorter range
// must remain available afterwards: never save a partial export.
sql("update public.payments set client_name=repeat('fiction',70) where agent_key='staff-own';");
const oversized=await result(agent,'payments','mine');
assert.equal(oversized.ok,false);
assert.equal((await oversized.json()).code,'54000');
const stillOwn=await result(agent,'expenses','mine');
assert.equal(stillOwn.ok,true);
assert.equal((await stillOwn.json()).rowCount,1);
console.log('PASS local gateway rejects row and byte overflow without affecting independent report reads');
