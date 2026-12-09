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
const invitee = { id: "invitee-fixture", schedule_item_id: meeting.id, staff_key: "test", status: "accepted" };
const json = (rows) => new Response(JSON.stringify(rows), { headers: { "Content-Type": "application/json" } });

function setup({ blockOldTask = false, blockInvitees = false, deferOldMeeting = false } = {}) {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const calls = [];
  let releaseMeeting;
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
      if (table === "schedule_items") return json([meeting]);
      return json([invitee]);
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
    useScheduleMeetings: load("use-schedule-meetings.ts").useScheduleMeetings, finishOldMeeting: () => releaseMeeting() };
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

test("a late January meeting response cannot start an invitee read after February is selected", async () => {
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
    assert.deepEqual(calls.map(x => x.table), ["schedule_items", "schedule_items", "schedule_item_invitees"]);
    assert.equal(calls[2].signal, calls[1].signal);
    assert.equal(observer.getCurrentResult().data[0].invitees[0].status, "accepted");
  } finally { stop(); cache.clear(); }
});

test("leaving the calendar aborts the invitee read when it is already in flight", async () => {
  const { cache, calls, useScheduleMeetings } = setup({ blockInvitees: true });
  const observer = new QueryObserver(cache, useScheduleMeetings("staff-fixture", ...january));
  const stop = observer.subscribe(() => {});
  await wait();
  assert.equal(calls[1].table, "schedule_item_invitees");
  assert.equal(calls[1].signal.aborted, false);
  stop();
  await wait();
  assert.equal(calls[1].signal.aborted, true);
  cache.clear();
});
