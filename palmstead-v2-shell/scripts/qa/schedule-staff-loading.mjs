import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { createClient } from "@supabase/supabase-js";
import ts from "typescript";

const require = createRequire(import.meta.url);
const root = new URL("../../src/app/(main)/dashboard/operations/_components/", import.meta.url);
const read = (filename) => readFileSync(new URL(filename, root), "utf8");
const compiled = ts.transpileModule(read("use-schedule-meetings.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const tick = () => new Promise(setImmediate);

function setup() {
  const calls = [];
  const sb = createClient("https://example.invalid", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, opts) => {
      calls.push({ url: new URL(url), signal: opts.signal });
      return new Response(JSON.stringify([
        { agent_key: "A", name: "Fictional Staff", department: "Sales" },
        { agent_key: null, name: "No assigned identity", department: null },
      ]), { headers: { "Content-Type": "application/json" } });
    } },
  });
  const exports = {};
  runInNewContext(compiled, { exports, require(name) {
    if (name === "@/lib/supabase.client") return { requireSupabase: () => sb };
    if (name === "@tanstack/react-query") return { useQuery: (options) => options };
    if (name === "react") return require(name);
    throw new Error(`Unexpected eager import ${name}`);
  } });
  return { calls, options: exports.useActiveMeetingStaff };
}

test("no directory request until an identified user's picker opens", async () => {
  const { calls, options } = setup();
  const cache = new QueryClient();
  const observer = new QueryObserver(cache, { ...options(undefined, true), retry: false });
  const stop = observer.subscribe(() => {});
  await tick();
  observer.setOptions({ ...options("A", false), retry: false });
  await tick();
  assert.equal(calls.length, 0);
  observer.setOptions({ ...options("A", true), retry: false });
  await tick();
  assert.equal(calls.length, 1);
  const [req] = calls;
  assert.equal(req.url.pathname, "/rest/v1/profiles");
  assert.equal(req.url.searchParams.get("select"), "agent_key,name,department");
  assert.equal(req.url.searchParams.get("active"), "eq.true");
  assert.equal(req.url.searchParams.get("order"), "name.asc");
  assert.ok(req.signal);
  assert.deepEqual(JSON.parse(JSON.stringify(observer.getCurrentResult().data)), [{key:"A",name:"Fictional Staff",department:"Sales"}]);
  stop();
  cache.clear();
});

test("directory cache identity changes with the signed-in profile", () => {
  const { options } = setup();
  assert.notDeepEqual(options("A", true).queryKey, options("B", true).queryKey);
  assert.deepEqual(options("A", true).queryKey, options("A", false).queryKey);
});

test("schedule, meeting composer and task reassignment use their own visibility gates", () => {
  const schedule = read("my-schedule-screen.tsx");
  const meetings = read("schedule-meetings-dialogs.tsx");
  assert.match(schedule, /useActiveMeetingStaff\(profile\?\.key, profile\?\.role === "manager"\)/);
  assert.match(schedule, /useActiveMeetingStaff\(profile\?\.key, canReassign\)/);
  assert.match(schedule, /QuickAddForm[\s\S]+useActiveMeetingStaff\(profile\?\.key\)/);
  assert.match(meetings, /useActiveMeetingStaff\(profile\?\.key, open\)/);
  assert.match(meetings, /useActiveMeetingStaff\(profile\?\.key\)/);
});
