import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

// Local embedded PostgreSQL only. The fake net.http_post never opens a socket.
// Use the same PGLITE_MODULE convention as the existing database regression tests.
if (!process.env.PGLITE_MODULE) throw new Error('Set PGLITE_MODULE to an installed local PGlite ESM entry point.');
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE).href);
const db = await PGlite.create();
const migration = await readFile(new URL('../supabase/migrations/20261229085552_finance_sms_idle_dispatch_guard.sql', import.meta.url), 'utf8');
const sources = [
  ['receipt', 'finance_receipt_sms_outbox', 'dispatch_finance_receipt_sms', 'finance_receipt_sms_worker_token', 'process-finance-receipt-sms', 'finance_payment_approval', '20261024183832_finance_payment_receipt_sms_outbox.sql'],
  ['monthly', 'finance_monthly_payment_reminder_outbox', 'dispatch_finance_monthly_reminders', 'finance_monthly_reminder_worker_token', 'process-finance-monthly-reminders', 'finance_monthly_reminder_cron', '20261024192215_finance_monthly_reminder_worker.sql'],
];
async function baseline(name, file) {
  const sql = await readFile(new URL('../supabase/migrations/' + file, import.meta.url), 'utf8');
  const start = sql.indexOf('create or replace function public.' + name + '()');
  assert.ok(start >= 0, name);
  const end = sql.indexOf('$$;', start);
  assert.ok(end > start, name);
  return sql.slice(start, end + 3);
}
const rows = async (sql) => (await db.query(sql)).rows;
const posts = async () => (await rows('select count(*)::int n from net.fixture_posts'))[0].n;
const clear = async () => db.exec('truncate net.fixture_posts; truncate public.finance_receipt_sms_outbox; truncate public.finance_monthly_payment_reminder_outbox;');
const both = async () => db.exec('select public.dispatch_finance_receipt_sms(); select public.dispatch_finance_monthly_reminders();');
const ticks = async () => db.exec('do $$ begin for i in 1..1440 loop perform public.dispatch_finance_receipt_sms(); perform public.dispatch_finance_monthly_reminders(); end loop; end $$;');

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema vault; create schema net;
    create table vault.decrypted_secrets(name text primary key, decrypted_secret text);
    insert into vault.decrypted_secrets values
      ('finance_receipt_sms_worker_token','fictional-receipt-token'),
      ('finance_monthly_reminder_worker_token','fictional-monthly-token');
    create table net.fixture_posts(id bigint generated always as identity, url text, headers jsonb, body jsonb);
    create function net.http_post(url text, headers jsonb, body jsonb)
      returns bigint language sql as $$ insert into net.fixture_posts(url, headers, body) values($1,$2,$3) returning id $$;
    create table public.finance_receipt_sms_outbox(id integer primary key, status text not null, next_attempt_at timestamptz, lease_until timestamptz);
    create table public.finance_monthly_payment_reminder_outbox(id integer primary key, status text not null, next_attempt_at timestamptz, lease_until timestamptz);
  `);
  for (const [, , fn, , , , file] of sources) {
    await db.exec(await baseline(fn, file));
    await db.exec(`revoke all on function public.${fn}() from public, anon, authenticated; grant execute on function public.${fn}() to service_role;`);
  }
  const acl = async () => rows(`select proname,proacl::text,prosecdef,proconfig from pg_proc where proname in ('dispatch_finance_receipt_sms','dispatch_finance_monthly_reminders') order by proname`);
  const oldAcl = await acl();
  await ticks();assert.equal(await posts(),2880,'old idle logical ticks issue 2,880 mock calls');
  await clear();
  await db.exec(migration);
  assert.deepEqual(await acl(), oldAcl, 'CREATE OR REPLACE preserves owner grants, security definer and settings');
  for (const [, , fn] of sources) {
    for (const role of ['anon','authenticated','service_role']) {
      const decision = await rows(`select has_function_privilege('${role}','public.${fn}()','execute') as allowed`);
      assert.equal(decision[0].allowed,role==='service_role');
    }
  }
  await ticks();assert.equal(await posts(),0,'new idle logical ticks make zero mock calls');
  for (const [label, table, fn, token, endpoint, source] of sources) {
    await clear();
    await db.exec(`
      insert into public.${table} values
        (1,'queued',now()+interval '1 hour',null),
        (2,'sending',now(),now()+interval '5 minutes'),
        (3,'accepted',now()-interval '1 day',null),
        (4,'needs_review',now()-interval '1 day',null),
        (5,'failed',now()-interval '1 day',null),
        (6,'cancelled',now()-interval '1 day',null),
        (7,'sending',now(),null);
      select public.${fn}();
    `);
    assert.equal(await posts(),0,label+' future, terminal and unexpired leases idle');
    await db.exec(`begin; insert into public.${table} values (8,'sending',now(),now()); select public.${fn}(); commit;`);
    assert.equal(await posts(),0,label+' lease equal to now is not expired');
    await db.exec(`update public.${table} set lease_until=now()-interval '1 second' where id=8;`);
    const before=await rows(`select * from public.${table} order by id`);
    await both();
    assert.equal(await posts(),1,label+' expired sending must wake worker for needs-review cleanup');
    assert.deepEqual(await rows(`select * from public.${table} order by id`),before,label+' dispatch never changes queue rows');
    const post=(await rows('select url,headers,body from net.fixture_posts'))[0];
    assert.equal(post.url,'https://sbydzrlzqxcdbudjaube.supabase.co/functions/v1/'+endpoint);
    assert.equal(post.headers['x-internal-secret'],'fictional-'+label+'-token');assert.equal(post.body.source,source);
    await clear();
    await db.exec(`begin; insert into public.${table} values (1,'queued',now(),null),(2,'queued',now()-interval '1 minute',null); select public.${fn}(); commit;`);
    assert.equal(await posts(),1,label+' due now and existing retries wake exactly one worker per tick');
    await clear();
    await db.exec(`delete from vault.decrypted_secrets where name='${token}';`);
    await assert.rejects(db.exec(`select public.${fn}();`),/worker token is not configured/);
    assert.equal(await posts(),0,label+' missing credential still raises while idle');
    await db.exec(`insert into vault.decrypted_secrets values ('${token}','fictional-${label}-token');`);
    console.log('PASS',label,'idle/future/terminal, due-now, expired lease, unchanged rows and token/configuration diagnostics');
  }
  assert.doesNotMatch(migration,/cron\.(schedule|alter_job|unschedule)|alter table|\bgrant\b/i);
  console.log('PASS 2,880 idle mock calls before; zero after. No actual HTTP, SMS, real credentials, production data or schedule changes.');
} finally { await db.close(); }
