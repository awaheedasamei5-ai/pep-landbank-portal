import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createClient } from "@supabase/supabase-js";
import ts from "typescript";

const folder = new URL("../../src/app/(main)/dashboard/operations/_components/", import.meta.url);
const read = (name) => readFileSync(new URL(name, folder), "utf8");
const compiled = ts.transpileModule(read("use-my-schedule.ts"), { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const tick = () => new Promise(setImmediate);
const from = "2026-09-10";
const to = "2026-12-12";

function fixture() {
  const calls = [];
  let fails = false;
  const sb = createClient("https://example.invalid", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, { signal }) => {
      const request = new URL(url);
      calls.push({ request, signal });
      const openOnly = request.searchParams.has("status");
      const linked = request.searchParams.has("id");
      if (linked) {
        if (fails) return new Response(JSON.stringify({ message: "Temporary read failure" }), { status: 400, headers: { "Content-Type": "application/json" } });
        const exactMatch = request.searchParams.get("id") === "eq.task-fixture" &&
          request.searchParams.get("assigned_to") === "eq.staff-a" &&
          request.searchParams.get("item_date") === "eq.2026-12-09";
        return new Response(JSON.stringify(exactMatch ? [{ id: "task-fixture", status: "open", assigned_to: "staff-a", item_date: "2026-12-09", notes: "Fixture notes" }] : []), { headers: { "Content-Type": "application/json" } });
      }
      const person = request.searchParams.get("assigned_to").slice(3);
      const body = fails && openOnly
        ? { message: "Temporary read failure" }
        : [{ id: person, assigned_to: person, status: "open", title: "Fictional task", notes: "Fixture notes", contact: "Fixture contact", start_time: "08:00:00" }, ...(!openOnly ? [{ id: "done", status: "done" }] : [])];
      return new Response(JSON.stringify(body), { status: fails && openOnly ? 400 : 200, headers: { "Content-Type": "application/json" } });
    } },
  });
  const exports = {};
  runInNewContext(compiled, { exports, require(name) {
    if (name === "@/lib/supabase.client") return { requireSupabase: () => sb };
    if (name === "@tanstack/react-query") return { useQuery: (options) => options };
    if (name === "./schedule-conflicts" || name === "./schedule-time.ts") return {};
    throw new Error(name);
  } });
  return { calls, ...exports, fail: (value) => { fails = value; } };
}

test("urgency requests open tasks only with identical bounds and full detail fields", async () => {
  const { calls, useUrgentScheduleTasks, useMySchedule } = fixture();
  const full = useMySchedule("staff-a", from, to);
  const urgency = useUrgentScheduleTasks("manager", "staff-a", from, to);
  const result = await urgency.queryFn({ signal: new AbortController().signal });
  await full.queryFn({ signal: new AbortController().signal });
  const [urgent, calendar] = calls.map(({ request }) => request.searchParams);
  assert.equal(urgent.get("status"), "eq.open");
  assert.equal(calendar.has("status"), false);
  for (const name of ["assigned_to", "item_date", "order", "select"]) {
    assert.deepEqual(urgent.getAll(name), calendar.getAll(name));
  }
  assert.deepEqual(urgent.getAll("item_date"), [`gte.${from}`, `lte.${to}`]);
  assert.equal(result[0].notes, "Fixture notes");
  assert.equal(result[0].contact, "Fixture contact");
  assert.equal(result[0].startTime, "08:00");
  assert.equal(urgency.queryKey[0], "myTodos");
  assert.notDeepEqual(urgency.queryKey, full.queryKey);
  assert.equal(urgency.refetchInterval, full.refetchInterval);
});

test("a blocked viewer starts no read; switching team member or viewer isolates results", async () => {
  const { calls, useUrgentScheduleTasks } = fixture();
  const cache = new QueryClient();
  const observer = new QueryObserver(cache, { ...useUrgentScheduleTasks(undefined, "staff-a", from, to), retry: false });
  const stop = observer.subscribe(() => {});
  try {
    await tick();
    assert.equal(calls.length, 0);
    for (const assignee of ["staff-a", "staff-b"]) {
      observer.setOptions({ ...useUrgentScheduleTasks("manager-a", assignee, from, to), retry: false });
      assert.equal(observer.getCurrentResult().data, undefined);
      await tick();
      assert.equal(observer.getCurrentResult().data[0].id, assignee);
    }
    observer.setOptions({ ...useUrgentScheduleTasks("manager-b", "staff-b", from, to), retry: false });
    assert.equal(observer.getCurrentResult().data, undefined);
    await tick();
    assert.equal(calls.length, 3);
  } finally { stop(); cache.clear(); }
});

test("urgency failure doesn't affect the calendar and can be retried", async () => {
  const { useMySchedule, useUrgentScheduleTasks, fail } = fixture();
  const cache = new QueryClient();
  const urgency = { ...useUrgentScheduleTasks("staff-a", "staff-a", from, to), retry: false };
  fail(true);
  await assert.rejects(cache.fetchQuery(urgency), (error) => error.message === "Temporary read failure");
  const calendar = await cache.fetchQuery(useMySchedule("staff-a", from, to));
  assert.equal(calendar.length, 2);
  fail(false);
  assert.equal((await cache.fetchQuery(urgency)).length, 1);
  cache.clear();
});

test("screen distinguishes an unavailable urgency check without replacing the calendar", () => {
  const screen = read("my-schedule-screen.tsx");
  assert.match(screen, /useUrgentScheduleTasks\(\s*canViewTodos \? profile\?\.key : undefined,[\s\S]+?addScheduleDays\(today, -90\),\s*addScheduleDays\(today, 3\)/);
  assert.match(screen, /triageTodos\.isError[\s\S]+?Retry task check/);
  assert.match(screen, /void triageTodos\.refetch\(\)/);
  assert.match(screen, /!triageTodos\.isError && overdue\.length > 0/);
  assert.match(screen, /!triageTodos\.isError && dueSoon\.length > 0/);
  assert.match(screen, /onClick=\{\(\) => setSelected\(todo\)\}/);
});


const reminder = { id: "task-fixture", date: "2026-12-09" };

test("a reminder fetches one matching task and does not start a second polling loop", async () => {
  const { calls, useLinkedScheduleTask } = fixture();
  const opts = useLinkedScheduleTask("staff-a", reminder);
  const cache = new QueryClient();
  try {
    const task = await cache.fetchQuery(opts);
    assert.equal(calls.length, 1);
    const filter = calls[0].request.searchParams;
    assert.equal(filter.get("assigned_to"), "eq.staff-a");
    assert.equal(filter.get("item_date"), "eq.2026-12-09");
    assert.equal(filter.get("id"), "eq.task-fixture");
    assert.equal(task.id, reminder.id);
    assert.equal(task.notes, "Fixture notes");
    assert.ok(calls[0].signal);
    assert.equal(opts.refetchInterval, undefined);
    assert.equal(opts.queryKey[0], "myTodos");
  } finally { cache.clear(); }
});

test("another assignee, an old date, and an absent task return no record", async () => {
  const { useLinkedScheduleTask } = fixture();
  const cache = new QueryClient();
  try {
    for (const opts of [
      useLinkedScheduleTask("staff-b", reminder),
      useLinkedScheduleTask("staff-a", { ...reminder, date: "2026-12-08" }),
      useLinkedScheduleTask("staff-a", { ...reminder, id: "absent" }),
    ]) assert.equal(await cache.fetchQuery(opts), null);
  } finally { cache.clear(); }
});

test("no granted profile or no link means no read, and failure is distinct from no match", async () => {
  const { calls, fail, useLinkedScheduleTask } = fixture();
  const cache = new QueryClient();
  const observer = new QueryObserver(cache, useLinkedScheduleTask(undefined, reminder));
  const stop = observer.subscribe(() => {});
  try {
    observer.setOptions(useLinkedScheduleTask("staff-a", null));
    await tick();
    assert.equal(calls.length, 0);
    fail(true);
    observer.setOptions({ ...useLinkedScheduleTask("staff-a", reminder), retry: false });
    await tick();
    assert.equal(observer.getCurrentResult().isError, true);
    assert.equal(observer.getCurrentResult().data, undefined);
    fail(false);
    assert.equal((await observer.refetch()).data.id, reminder.id);
  } finally { stop(); cache.clear(); }
});

test("linked task dialog waits for a successful fresh result and offers its own retry", () => {
  const screen = read("my-schedule-screen.tsx");
  assert.match(screen, /useLinkedScheduleTask\(canViewTodos \? profile\?\.key : undefined, linkedTodo\)/);
  assert.match(screen, /!linkedTodoQuery\.isSuccess \|\| linkedTodoQuery\.isFetching/);
  assert.match(screen, /setSelected\(linkedTodoQuery\.data\)/);
  assert.match(screen, /linkedTodoQuery\.data === null[\s\S]+?Task unavailable/);
  assert.match(screen, /linkedTodoQuery\.isError[\s\S]+?void linkedTodoQuery\.refetch\(\)/);
});
