import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createClient } from "@supabase/supabase-js";
import ts from "typescript";

const folder = new URL("../../src/app/(main)/dashboard/operations/_components/", import.meta.url);
const wait = () => new Promise(setImmediate);
const january = ["2027-01-01", "2027-01-31"];
const february = ["2027-02-01", "2027-02-28"];
const meeting = { id: "meeting-fixture", status: "scheduled", title: "Fictional team meeting", start_time: "09:00:00" };
const other = { ...meeting, id: "second-fixture", title: "Other meeting" };
const invitee = { id: "invitee-fixture", schedule_item_id: meeting.id, staff_key: "test", status: "accepted" };
const json = (rows) => new Response(JSON.stringify(rows), { headers: { "Content-Type": "application/json" } });

function setup({ blockOldTask = false, blockInvitees = false, deferOldMeeting = false } = {}) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const calls = [];
  let releaseMeeting;
  let failInvitees = false;
  const sb = createClient("https://example.invalid", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, { signal }) => {
      const request = new URL(url);
      const isJan = request.searchParams.getAll("item_date").includes("gte.2027-01-01");
      const table = request.pathname.split("/").at(-1);
      calls.push({ table, signal, request });
      if (table === "op_todos" && isJan && blockOldTask || table === "schedule_item_invitees" && blockInvitees) {
        return new Promise((_, reject) => {
          if (signal.aborted) reject(signal.reason);
          else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      }
      if (table === "op_todos") return json([{ id: isJan ? "jan" : "feb", status: "open" }]);
      if (table === "schedule_items" && isJan && deferOldMeeting) return new Promise(resolve => { releaseMeeting = () => resolve(json([meeting])); });
      if (table === "schedule_items") {
        const id = request.searchParams.get("id");
        return json(id ? [meeting, other].filter(row => id === `eq.${row.id}`) : [meeting, other]);
      }
      if (failInvitees && request.searchParams.get("schedule_item_id") === `eq.${meeting.id}`) {
        return new Response(JSON.stringify({ message: "Invitee read failed" }), {status:400, headers:{"Content-Type":"application/json"}});
      }
      return json(request.searchParams.get("schedule_item_id") === `eq.${meeting.id}` ? [invitee] : []);
    } },
  });
  function load(name) {
    const exports = {};
    const compiled = ts.transpileModule(readFileSync(new URL(name, folder), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText;
    runInNewContext(compiled, { exports, require(name) {
      if (name === "@/lib/supabase.client") return { requireSupabase: () => sb };
      if (name === "@tanstack/react-query") return { useQuery: options => options, useQueryClient: () => cache };
      if (name === "react") return { useEffect() {} };
      if (name === "./schedule-conflicts" || name === "./schedule-time.ts") return {};
      throw new Error(name);
    } });
    return exports;
  }
  return { cache, calls, useMySchedule: load("use-my-schedule.ts").useMySchedule,
    ...load("use-schedule-meetings.ts"), finishOldMeeting: () => releaseMeeting(), failInvitees: (value) => { failInvitees = value; } };
}

test("changing month stops the unused task request but completes the new one", async () => {
  const { cache, calls, useMySchedule } = setup({ blockOldTask: true });
  const observer = new QueryObserver(cache, useMySchedule("staff-fixture", ...january));
  const stop = observer.subscribe(() => {});
  try {
    await wait();
    assert.equal(calls.length, 1);
    observer.setOptions(useMySchedule("staff-fixture", ...february));
    await wait();
    assert.equal(calls[0].signal.aborted, true);
    assert.equal(calls[1].request.searchParams.get("assigned_to"), "eq.staff-fixture");
    assert.equal(calls[1].request.searchParams.has("status"), false);
    assert.equal(observer.getCurrentResult().data[0].id, "feb");
  } finally { stop(); cache.clear(); }
});

test("changing meeting ranges aborts old rows and never requests attendees", async () => {
  const { cache, calls, useScheduleMeetings, finishOldMeeting } = setup({ deferOldMeeting: true });
  const observer = new QueryObserver(cache, useScheduleMeetings("staff-fixture", ...january));
  const stop = observer.subscribe(() => {});
  try {
    await wait();
    observer.setOptions(useScheduleMeetings("staff-fixture", ...february));
    await wait();
    finishOldMeeting();
    await wait();
    assert.equal(calls[0].signal.aborted, true);
    assert.deepEqual(calls.map(x => x.table), ["schedule_items", "schedule_items"]);
    assert.equal(observer.getCurrentResult().data.length, 2);
    assert.equal("invitees" in observer.getCurrentResult().data[0], false);
  } finally { stop(); cache.clear(); }
});

test("closing selected detail aborts the invitee read when it is already in flight", async () => {
  const { cache, calls, useScheduleMeetingDetails } = setup({ blockInvitees: true });
  const observer = new QueryObserver(cache, useScheduleMeetingDetails("staff-fixture", meeting.id));
  const stop = observer.subscribe(() => {});
  await wait();
  assert.equal(calls[1].table, "schedule_item_invitees");
  assert.equal(calls[1].signal.aborted, false);
  stop();
  await wait();
  assert.equal(calls[1].signal.aborted, true);
  cache.clear();
});

test("one meeting's failed attendee read leaves both tiles visible; its detail can retry independently", async () => {
  const { cache, calls, useScheduleMeetings, useScheduleMeetingDetails, failInvitees } = setup();
  const period = useScheduleMeetings("staff-fixture", ...january);
  const first = useScheduleMeetingDetails("staff-fixture", meeting.id);
  const second = useScheduleMeetingDetails("staff-fixture", other.id);
  try {
    assert.deepEqual(Array.from(await cache.fetchQuery(period), x => x.id), [meeting.id, other.id]);
    assert.deepEqual(calls.map(x => x.table), ["schedule_items"]);
    failInvitees(true);
    await assert.rejects(cache.fetchQuery(first), x => x.message === "Invitee read failed");
    assert.equal(cache.getQueryData(first.queryKey), undefined);
    assert.equal(cache.getQueryData(period.queryKey).length, 2);
    const secondResult = await cache.fetchQuery(second);
    assert.equal(secondResult.id, other.id);
    assert.equal(secondResult.invitees.length, 0);
    failInvitees(false);
    const detail = await cache.fetchQuery(first);
    assert.equal(detail.id, meeting.id);
    assert.equal(detail.invitees[0].status, "accepted");
    assert.equal(calls.at(-1).request.searchParams.get("schedule_item_id"), `eq.${meeting.id}`);
    assert.equal(calls.at(-1).signal, calls.at(-2).signal);
    assert.equal(first.queryKey[0], period.queryKey[0]);
    assert.notDeepEqual(first.queryKey, useScheduleMeetingDetails("different-staff", meeting.id).queryKey);
  } finally { cache.clear(); }
});

test("a closed or blocked detail does not fetch, and an unavailable meeting never reads attendees", async () => {
  const { cache, calls, useScheduleMeetingDetails } = setup();
  const observer = new QueryObserver(cache, useScheduleMeetingDetails("staff-fixture", null));
  const close = observer.subscribe(() => {});
  try {
    observer.setOptions(useScheduleMeetingDetails(undefined, meeting.id));
    await wait();
    assert.equal(calls.length, 0);
    assert.equal(await cache.fetchQuery(useScheduleMeetingDetails("staff-fixture", "unavailable")), null);
    assert.deepEqual(calls.map(x => x.table), ["schedule_items"]);
  } finally { close(); cache.clear(); }
});

test("detail actions require exact verified details, and refresh includes both calendar and selected detail", () => {
  const screen = readFileSync(new URL("my-schedule-screen.tsx", folder), "utf8");
  const source = readFileSync(new URL("use-schedule-meetings.ts", folder), "utf8");
  assert.match(screen, /meetingDetails\.isSuccess && meetingDetails\.data\?\.id === selectedMeetingId/);
  assert.match(screen, /selectedMeetingId && \(verifiedMeeting \? \[?\(?\s*<ScheduleMeetingDetails/);
  assert.match(screen, /meetingDetails\.isError[\s\S]*?meetingDetails\.refetch\(\)/);
  assert.match(source, /table: "schedule_item_invitees"[\s\S]*?invalidate/);
  assert.ok((source.match(/invalidateQueries\(\{ queryKey: MEETINGS_KEY \}\)/g) ?? []).length >= 5);
});
