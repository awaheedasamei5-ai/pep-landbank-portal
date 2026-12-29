import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Local PostgreSQL simulation only. No HTTP requests, provider or credentials.
if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to a local PGlite ESM entry point.');
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db = await PGlite.create();
const source = async (file) => readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8');
const older = await source('20261024102956_operations_task_reminder_delivery.sql');
const newer = await source('20261024114000_operations_reminder_delivery_health.sql');
const migration = await source('20261229093247_operations_sms_idle_dispatch_guard.sql');
function routine(sql, name) {
  const start = sql.indexOf('create or replace function public.' + name + '(');
  assert.ok(start >= 0, name);
  return sql.slice(start, sql.indexOf('$$;', start) + 3);
}
const rows = async (sql) => (await db.query(sql)).rows;
const count = async (sql) => (await rows(sql))[0].n;
const posts = async () => count('select count(*)::int n from net.fixture_posts');
const dispatch = () => db.exec('select public.dispatch_op_todo_missed_sms()');
const ticks = () => db.exec('do $$ begin for i in 1..1440 loop perform public.dispatch_op_todo_missed_sms(); end loop; end $$;');
const clear = () => db.exec('truncate net.fixture_posts, public.op_todo_sms_outbox, public.op_todos');
const openTask = (minAgo, agent = 'fixture-staff') => db.exec(`
  insert into public.op_todos(id,title,status,assigned_to,item_date,start_time)
  select gen_random_uuid(),'Fictional task','open','${agent}',
    ((clock_timestamp() - interval '${minAgo} minutes') at time zone 'Africa/Accra')::date,
    ((clock_timestamp() - interval '${minAgo} minutes') at time zone 'Africa/Accra')::time;
`);
const queue = (status, next, lease = 'null') => db.exec(`
  insert into public.op_todo_sms_outbox(todo_id,event_kind,idempotency_key,recipient_key,scheduled_for,message_body,status,next_attempt_at,lease_until)
  select id,'due',id::text,'fixture-staff',(item_date+start_time) at time zone 'Africa/Accra','fixture', '${status}',${next},${lease}
  from public.op_todos limit 1;
`);
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema vault; create schema net; create schema auth;
    create function auth.jwt() returns jsonb language sql as $$ select '{"role":"service_role"}'::jsonb $$;
    create table vault.decrypted_secrets(name text primary key,decrypted_secret text);
    insert into vault.decrypted_secrets values ('op_todo_sms_worker_token','fictional-token');
    create table net.fixture_posts(id bigint generated always as identity,url text,headers jsonb,body jsonb);
    create function net.http_post(url text,headers jsonb,body jsonb) returns bigint language sql
      as $$ insert into net.fixture_posts(url,headers,body) values($1,$2,$3) returning id $$;
    create table public.op_todos(id uuid primary key,title text,status text,assigned_to text,item_date date,start_time time,
      sms_notified_at timestamptz,sms_missed_notified_at timestamptz);
    create table public.profiles(agent_key text primary key,phone text);
    insert into public.profiles values('fixture-staff','0000000000'),('fixture-other','0000000000');
    create table public.op_todo_reminder_settings(singleton boolean primary key,missed_sms_enabled_after timestamptz,missed_grace_minutes integer);
    insert into public.op_todo_reminder_settings values(true,clock_timestamp()-interval '2 days',15);
    create table public.op_todo_sms_outbox(
      id uuid primary key default gen_random_uuid(),todo_id uuid not null,event_kind text not null,idempotency_key text not null unique,
      recipient_key text not null,recipient_phone text,scheduled_for timestamptz not null,message_body text not null,
      status text not null,attempt_count integer not null default 0,next_attempt_at timestamptz not null default now(),
      lease_until timestamptz,last_error text,created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
      unique(todo_id,event_kind));
  `);
  for (const [sql,name] of [[older,'enqueue_op_todo_missed_sms'],[older,'claim_op_todo_sms_outbox'],[newer,'enqueue_op_todo_due_sms'],[newer,'dispatch_op_todo_missed_sms']]) {
    await db.exec(routine(sql,name));
  }
  await db.exec('revoke all on function public.dispatch_op_todo_missed_sms() from public, anon, authenticated; grant execute on function public.dispatch_op_todo_missed_sms() to service_role;');
  const metadata = async () => rows(`select proname,proacl::text,prosecdef,proconfig,case when proname<>'dispatch_op_todo_missed_sms' then md5(pg_get_functiondef(oid)) end as unchanged from pg_proc where proname in ('dispatch_op_todo_missed_sms','enqueue_op_todo_due_sms','enqueue_op_todo_missed_sms','claim_op_todo_sms_outbox') order by proname`);
  const before = await metadata();
  await ticks(); assert.equal(await posts(),1440);
  await clear(); await db.exec(migration);
  assert.deepEqual(await metadata(),before);
  for (const role of ['anon','authenticated','service_role']) assert.equal((await rows(`select has_function_privilege('${role}','public.dispatch_op_todo_missed_sms()','execute') as allowed`))[0].allowed,role==='service_role');
  await ticks(); assert.equal(await posts(),0);

  // Real enqueue functions add rows after transaction-start: the guard must see them.
  await db.exec('begin'); await openTask(1); await db.exec('select pg_sleep(0.02)'); await dispatch();
  assert.equal(await posts(),1);
  assert.equal(await count("select count(*)::int n from public.op_todo_sms_outbox where event_kind='due' and next_attempt_at>now()"),1);
  await db.exec('commit');
  assert.equal(await count("select count(*)::int n from public.claim_op_todo_sms_outbox(10)"),1);
  const post = (await rows('select url,headers,body from net.fixture_posts'))[0];
  assert.equal(post.url,'https://sbydzrlzqxcdbudjaube.supabase.co/functions/v1/process-op-todo-missed-sms');
  assert.equal(post.headers['x-internal-secret'],'fictional-token'); assert.equal(post.body.source,'operations_task_reminders');

  await clear(); await openTask(30); await dispatch();
  assert.equal(await posts(),1); assert.equal(await count("select count(*)::int n from public.op_todo_sms_outbox where event_kind='missed' and status='queued'"),1);
  await clear(); await openTask(-20); await dispatch(); assert.equal(await posts(),0);
  await clear(); await openTask(1,'no-phone'); await dispatch(); assert.equal(await posts(),0);
  assert.equal(await count("select count(*)::int n from public.op_todo_sms_outbox where status='blocked'"),1);
  await db.exec("insert into public.profiles values('no-phone','0000000000')"); await dispatch();
  assert.equal(await posts(),1); assert.equal(await count("select count(*)::int n from public.op_todo_sms_outbox where status='queued'"),1);

  // Prevent synthetic enqueue from adding unrelated records during queue cases.
  for (const [status,next,lease,expected] of [
    ['queued',"now()+interval '5 minutes'",'null',0],
    ['queued',"now()+interval '15 seconds'",'null',1],
    ['queued',"now()-interval '1 second'",'null',1],
    ['sending','now()',"now()+interval '5 minutes'",0],
    ['sending','now()',"now()+interval '15 seconds'",1],
    ['sending','now()',"now()-interval '1 second'",1],
    ['accepted','now()','null',0],['needs_review','now()','null',0],
    ['failed','now()','null',0],['cancelled','now()','null',0],['blocked','now()','null',0]
  ]) {
    await clear(); await openTask(-20); await queue(status,next,lease);
    const snapshot=await rows('select * from public.op_todo_sms_outbox');
    await dispatch(); assert.equal(await posts(),expected,status+' '+next+' '+lease);
    assert.deepEqual(await rows('select * from public.op_todo_sms_outbox'),snapshot);
    if (next.includes('15 seconds') || lease.includes('15 seconds')) {
      assert.equal(await count('select count(*)::int n from public.claim_op_todo_sms_outbox(10)'),0,'lookahead does not claim early');
      assert.deepEqual(await rows('select * from public.op_todo_sms_outbox'),snapshot);
    }
    if (status==='sending' && lease.includes('-interval')) {
      assert.equal(await count('select count(*)::int n from public.claim_op_todo_sms_outbox(10)'),0);
      assert.equal(await count("select count(*)::int n from public.op_todo_sms_outbox where status='needs_review' and lease_until is null"),1);
    }
  }

  for (const change of ["status='completed'","assigned_to='fixture-other'","start_time=start_time+interval '1 hour'"]) {
    await clear(); await openTask(-20); await queue('queued','now()');
    await db.exec('update public.op_todos set '+change); await dispatch();
    assert.equal(await posts(),0); assert.equal(await count("select count(*)::int n from public.op_todo_sms_outbox where status='cancelled'"),1);
  }
  await clear(); await db.exec('delete from public.op_todo_reminder_settings'); await dispatch(); assert.equal(await posts(),1,'missing settings kept diagnosable');
  await clear(); await db.exec('delete from vault.decrypted_secrets');
  await assert.rejects(dispatch(),/worker token is not configured/); assert.equal(await posts(),0);
  assert.doesNotMatch(migration,/cron\.(schedule|alter_job|unschedule)|alter table|\bgrant\b/i);
  console.log('PASS 1,440 idle logical ticks: 1,440 mock HTTP calls before, zero after.');
  console.log('PASS real due/missed enqueue, same-transaction timestamps, future retries, near-due lookahead without early claims, expired lease review, blocked/unblocked, completed/reassigned/rescheduled cancellation, diagnostics and ACL.');
} finally { await db.close(); }
