import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const pglitePath = process.env.PGLITE_MODULE;
if (!pglitePath) throw new Error('Set PGLITE_MODULE to the local PGlite ESM entry point.');
const { PGlite } = await import(pathToFileURL(pglitePath).href);
const db = await PGlite.create();
const client = id => '00000000-0000-4000-8000-' + String(id).padStart(12, '0');
const active = client(1);
const archived = client(2);
const setStatus = (id, status) => db.query('update allocation_requests set status=$2 where id=$1', [id, status]);

try {
  await db.exec(`
    create schema app_allocation_private;
    create role anon;
    create role authenticated;
    create table public.leads(id uuid primary key, deleted_at timestamptz);
    create table public.allocation_requests(id uuid primary key, lead_id uuid references leads(id), status text);
    create function app_allocation_private.guard_new_active_request()
      returns trigger language plpgsql as $$begin return new; end;$$;
    revoke all on function app_allocation_private.guard_new_active_request() from public, anon, authenticated;
    create trigger allocation_guard_new_active_request before insert or update of lead_id,status
      on public.allocation_requests for each row execute function app_allocation_private.guard_new_active_request();
  `);
  await db.query('insert into leads values($1,null),($2,now())', [active, archived]);
  await db.query("insert into allocation_requests values($1,$2,'Pending'),($3,$2,'Allocated')", [client(12), archived, client(13)]);
  const migration = await readFile(new URL('../supabase/migrations/20261211190000_require_active_allocation_lead.sql', import.meta.url), 'utf8');
  await db.exec(migration);
  await assert.rejects(setStatus(client(12), 'Awaiting Authorization'), /active client record/);
  await assert.rejects(setStatus(client(13), 'Pending'), /active client record/);
  await assert.rejects(db.query("insert into allocation_requests values($1,$2,'Pending')", [client(14), archived]), /active client record/);
  await assert.rejects(db.query("insert into allocation_requests values($1,null,'Pending')", [client(15)]), /active client record/);
  assert.deepEqual((await db.query('select status from allocation_requests where lead_id=$1 order by id', [archived])).rows,
    [{ status: 'Pending' }, { status: 'Allocated' }]);

  await db.query("insert into allocation_requests values($1,$2,'Pending')", [client(16), active]);
  await setStatus(client(16), 'Awaiting Authorization');
  await setStatus(client(16), 'Allocated');
  await assert.rejects(db.query("insert into allocation_requests values($1,$2,'Pending')", [client(17), active]), /already has an active/);
  await setStatus(client(16), 'Cancelled');
  await assert.rejects(setStatus(client(16), 'Pending'), /remain in history/);
  await db.query("insert into allocation_requests values($1,$2,'Pending')", [client(17), active]);
  console.log('PASS archived history, pending and allocated guards, active progression, duplicates and cancellation');
} finally {
  await db.close();
}
