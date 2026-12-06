import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

if (!process.env.PGLITE_MODULE) throw new Error("Set PGLITE_MODULE to the installed PGlite ESM entry.");
const { PGlite } = await import(pathToFileURL(process.env.PGLITE_MODULE));
const db = new PGlite();
const migration = new URL("../supabase/migrations/20261206081142_staff_reported_call_timing.sql", import.meta.url);
const add = (action, start, end, logged = "2026-12-05T18:00Z") => db.query(
  "insert into activity_log(action,call_started_at,call_ended_at,created_at) values ($1,$2,$3,$4) returning *",
  [action, start, end, logged],
);

try {
  await db.exec(`
    create table public.activity_log(id bigint generated always as identity primary key, action text, created_at timestamptz default now());
    insert into activity_log(action, created_at) values ('Call', '2026-12-03T12:00Z'), ('Payment logged', '2026-12-01T12:00Z');
    set timezone='Pacific/Auckland';
  `);
  await db.exec(await readFile(migration, "utf8"));
  const legacy = (await db.query("select * from activity_log order by id")).rows;
  assert.equal(legacy.length, 2);
  assert.ok(legacy.every((entry) => entry.call_started_at === null && entry.call_ended_at === null));
  assert.equal(new Date(legacy[0].created_at).toISOString(), "2026-12-03T12:00:00.000Z");

  const valid = (await add("Call", "2026-12-04T23:53Z", "2026-12-05T00:01Z")).rows[0];
  assert.equal(new Date(valid.call_started_at).toISOString(), "2026-12-04T23:53:00.000Z");
  assert.equal(new Date(valid.call_ended_at).toISOString(), "2026-12-05T00:01:00.000Z");
  assert.equal(new Date(valid.created_at).toISOString(), "2026-12-05T18:00:00.000Z");
  assert.equal((await add("Call", null, null)).rows[0].call_started_at, null);
  assert.equal((await add("Email", null, null)).rows[0].call_ended_at, null);
  assert.equal((await add("Call", "2026-12-05T10:00Z", "2026-12-05T10:00Z")).rowCount ?? 1, 1);
  for (const bad of [
    ["Call", "2026-12-05T12:01Z", null],
    ["Call", null, "2026-12-05T12:01Z"],
    ["Call", "2026-12-05T12:01Z", "2026-12-05T11:01Z"],
    ["Call", "2026-12-05T12:01Z", "2026-12-05T18:01Z"],
    ["Call", "2026-12-05T12:01:28Z", "2026-12-05T13:01Z"],
    ["Call", "2026-12-05T12:01Z", "infinity", "infinity"],
    ["Call", "1999-12-31T23:59Z", "2000-01-01T00:01Z"],
    ["Call", "2026-12-05T12:01Z", "2026-12-05T12:05Z", "infinity"],
    ["Call", "2026-12-05T12:01Z", "2026-12-05T12:05Z", null],
    ["WhatsApp message", "2026-12-05T12:01Z", "2026-12-05T13:01Z"],
    [null, "2026-12-05T12:01Z", "2026-12-05T13:01Z"],
  ]) {
    await assert.rejects(add(...bad), (e) => e.code === "23514" && /activity_log_manual_call_timing_check/.test(e.message));
  }
  await db.exec("alter table activity_log validate constraint activity_log_manual_call_timing_check");
  console.log("PASS: preserved legacy and non-call rows; accepted valid/minute/past-midnight and unknown timing; rejected 11 invalid rows.");
} finally {
  await db.close();
}
