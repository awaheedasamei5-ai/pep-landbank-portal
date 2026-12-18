// Disposable PostgreSQL fixture. No credentials or hosted database connection.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const native = process.env.PALMSTEAD_CORRECTION_PG_FIXTURE;
const modulePath = native ? process.env.PALMSTEAD_PG_CLIENT : process.env.PALMSTEAD_PGLITE_MODULE;
assert.match(modulePath ?? '', /^\/tmp\//);
const module = await import(pathToFileURL(modulePath));
const connect = async () => {
  assert.match(native ?? '', /^\/tmp\/palm-correction-lock-[a-zA-Z0-9]+$/);
  const { Client } = module.default ?? module;
  const client = new Client({host:'127.0.0.1',port:24592,user:'agent',database:'postgres'});
  await client.connect();
  assert.equal((await client.query('show data_directory')).rows[0].data_directory,native+'/data');
  return {query:client.query.bind(client),exec:client.query.bind(client),close:client.end.bind(client),pid:client.processID};
};
const db = native ? await connect() : new module.PGlite();
const migration = await readFile(new URL('../supabase/migrations/20261218104702_attendance_correction_review_snapshot.sql', import.meta.url), 'utf8');
const M = '01000000-0000-4000-8000-000000000001';
const S = '01000000-0000-4000-8000-000000000002';
const L = '02000000-0000-4000-8000-000000000001';
const C = '03000000-0000-4000-8000-000000000001';
const IN = '2026-12-17T09:00:43.123Z', OUT = '2026-12-18T01:12:05.121Z', NEW_OUT = '2026-12-18T01:15:00.000Z';
const read = async () => (await db.query(`
  select sign_in_at,sign_out_at,status,reviewed_by from attendance_log
  cross join attendance_corrections where attendance_log.id = $1 and attendance_corrections.id=$2
`,[L,C])).rows[0];
const as = async (role, uid = '', client = db) => {
  await client.exec('reset role');
  await client.query("select set_config('request.jwt.claim.sub',$1,false)",[uid]);
  await client.exec(`set role ${role}`);
};
const review = async (decision = 'apply', original = OUT, proposed = NEW_OUT, field = 'sign_out_at', client = db) =>
  (await client.query('select public.review_attendance_correction_snapshot($1,$2,$3,$4,$5,$6) as result',[C,L,field,original,proposed,decision])).rows[0].result;
const seed = async (actual = OUT, original = OUT) => {
  await db.exec('reset role');
  await db.query('delete from public.attendance_log where id=$1',[L]);
  await db.query("insert into public.attendance_log values ($1,'staff',$2,$3)",[L,IN,actual]);
  await db.query("insert into public.attendance_corrections values ($1,$2,'staff','sign_out_at',$3,$4,'submitted',null,null)",[C,L,original,NEW_OUT]);
};

try {
  await db.exec(`
    create role authenticated; create role anon;
    create schema auth;
    grant usage on schema auth to authenticated, anon;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    create table public.profiles(id uuid primary key, key text, role text, active boolean);
    insert into public.profiles values ('${M}','manager-key','manager',true), ('${S}','staff','agent',true);
    create function public.my_key() returns text language sql stable security definer set search_path = ''
      as $$ select key from public.profiles where id=auth.uid() and active $$;
    create function public.my_role() returns text language sql stable security definer set search_path = ''
      as $$ select role from public.profiles where id=auth.uid() and active $$;
    create table public.attendance_log(id uuid primary key,staff_key text not null,sign_in_at timestamptz,sign_out_at timestamptz);
    create table public.attendance_corrections(
      id uuid primary key,attendance_log_id uuid references public.attendance_log on delete cascade,
      staff_key text,field text,original_value timestamptz,proposed_value timestamptz,status text,reviewed_by text,reviewed_at timestamptz);
    alter table public.attendance_log enable row level security;
    alter table public.attendance_corrections enable row level security;
    create policy log_read on public.attendance_log for select using (staff_key=my_key() or my_role()='manager');
    create policy log_write on public.attendance_log for update using (staff_key=my_key() or my_role()='manager') with check (staff_key=my_key() or my_role()='manager');
    create policy correction_read on public.attendance_corrections for select using (staff_key=my_key() or my_role()='manager');
    create policy correction_write on public.attendance_corrections for update using (my_role()='manager') with check (my_role()='manager');
    grant select,update on public.attendance_log,public.attendance_corrections to authenticated;
  `);
  await db.exec(migration);
  await seed();
  await as('anon');
  await assert.rejects(review(), {code:'42501'});
  await as('authenticated', S);
  await assert.rejects(review(), {code:'42501'});
  await as('authenticated', M);
  await assert.rejects(review('other'),{code:'22023'});
  assert.equal(await review('apply',OUT,'2026-12-18T01:20:00.000Z'),'stale_request');
  assert.equal(await review('apply',OUT,NEW_OUT,'sign_in_at'),'stale_request');
  assert.equal(await review(),'applied');
  let row = await read();
  assert.equal(row.sign_in_at.toISOString(),IN);
  assert.equal(row.sign_out_at.toISOString(),NEW_OUT);
  assert.equal(row.reviewed_by,'manager-key');
  assert.equal(row.status,'applied');
  assert.equal(await review(),'stale_request');
  assert.equal(await review('reject'),'stale_request');

  const newer = '2026-12-18T02:08:00.000Z';
  await seed(newer);
  await as('authenticated', M);
  assert.equal(await review(),'stale_punch');
  assert.equal((await read()).sign_out_at.toISOString(),newer);
  assert.equal((await read()).status,'submitted');
  assert.equal(await review('reject'),'rejected');
  assert.equal((await read()).sign_out_at.toISOString(),newer);

  await seed(null,null);
  await as('authenticated', M);
  assert.equal(await review('apply',null),'applied');
  assert.equal((await read()).sign_out_at.toISOString(),NEW_OUT);

  await seed();
  await db.exec(`
    create function public.fail_decision_fixture() returns trigger language plpgsql as
      $$ begin raise exception 'fixture decision write failed'; end; $$;
    create trigger fail_decision before update on public.attendance_corrections
      for each row execute function public.fail_decision_fixture();
  `);
  await as('authenticated', M);
  await assert.rejects(review(), /fixture decision write failed/);
  row = await read();
  assert.equal(row.sign_out_at.toISOString(),OUT);
  assert.equal(row.status,'submitted');
  assert.equal(row.reviewed_by,null);
  await db.exec('reset role; drop trigger fail_decision on public.attendance_corrections;');

  if (native) {
    const second = await connect();
    await second.exec("set statement_timeout='8s'");
    const waited = async () => {
      for (let i=0;i<80;i++) {
        const {rows} = await db.query('select pg_blocking_pids($1) as blockers',[second.pid]);
        if (rows[0].blockers.includes(db.pid)) return;
        await new Promise(resolve=>setTimeout(resolve,15));
      }
      throw new Error('Did not observe a lock on the attendance row.');
    };
    let pending;
    try {
      await seed();
      await as('authenticated', M);
      await as('authenticated', M, second);
      await db.exec('begin');
      assert.equal(await review(),'applied');
      pending = review('reject',OUT,NEW_OUT,'sign_out_at',second);
      await waited();
      await db.exec('commit');
      assert.equal(await pending,'stale_request');
      assert.equal((await read()).status,'applied');

      await seed();
      await as('authenticated', S);
      await db.exec('begin');
      await db.query('update public.attendance_log set sign_out_at=$1 where id=$2',[newer,L]);
      pending = review('apply',OUT,NEW_OUT,'sign_out_at',second);
      await waited();
      await db.exec('commit');
      assert.equal(await pending,'stale_punch');
      assert.equal((await read()).sign_out_at.toISOString(),newer);
      assert.equal((await read()).status,'submitted');
      console.log('Two-session tests passed: approval versus rejection, and clock edit versus approval.');
    } finally {
      await db.exec('rollback').catch(()=>{});
      await pending?.catch(()=>{});
      await second.close();
    }
  }

  await db.exec('reset role');
  await db.query("update public.profiles set active=false where id=$1",[M]);
  await as('authenticated', M);
  await assert.rejects(review(), {code:'42501'});
  console.log('Attendance review PostgreSQL fixture passed: authorization, stale snapshot, duplicate decisions, null originals, and rollback.');
} finally {
  await db.close();
}
