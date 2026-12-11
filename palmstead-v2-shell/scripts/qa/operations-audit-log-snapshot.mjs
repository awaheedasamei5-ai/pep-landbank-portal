import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { QueryClient } from "@tanstack/react-query";
import { createClient } from "@supabase/supabase-js";
import ts from "typescript";

const base = new URL("../../src/app/(main)/dashboard/operations/_components/", import.meta.url);
const read = (file) => readFileSync(new URL(file, base), "utf8");
const compiled = ts.transpileModule(read("use-operations-audit-log.ts"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const filter = { actorKey: "all", projectId: "all", search: "", page: 0 };

function fixture() {
  const calls = [];
  const rows = Array.from({ length: 1001 }, (_, i) => ({
    id: String(1001 - i), issue_id: i % 2 ? "b" : "a", actor_key: i % 2 ? "second" : "first",
    verb: "updated", field: i === 1000 ? "state" : "name",
    new_value: i === 1000 ? "previous" : "Regular", created_at: "2026-12-09T10:00:00Z",
    comment: i === 1000 ? "Unique oldest fixture" : null,
  }));
  const tables = {
    op_issue_activity: rows,
    op_issues: [{ id: "a", name: "Same name", project_id: "p1", sequence_id: 1 }, { id: "b", name: "Same name", project_id: "p2", sequence_id: 1 }],
    op_projects: [{ id: "p1", name: "Same project", identifier: "AA" }, { id: "p2", name: "Same project", identifier: "BB" }],
    profiles: [{ id: "one", agent_key: "first", name: "Shared name" }, { id: "two", agent_key: "second", name: "Shared name" }],
    op_states: [{ id: "previous", name: "Historical label" }],
  };
  let fail = false;
  let profile = { active: true, key: "viewer", role: "manager" };
  let options;
  let result;
  const sb = createClient("https://example.invalid", "fixture", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, { signal }) => {
      const request = new URL(url);
      const table = request.pathname.split("/").at(-1);
      const offset = Number(request.searchParams.get("offset"));
      const limit = Math.min(400, Number(request.searchParams.get("limit")));
      const actor = request.searchParams.get("actor_key")?.slice(3);
      const wanted = tables[table].filter(row => !actor || row.actor_key === actor);
      const data = wanted.slice(offset, offset + limit);
      calls.push({ table, offset, actor, signal, order: request.searchParams.get("order") });
      if (fail && table === "op_issue_activity" && offset > 0) {
        return new Response(JSON.stringify({ message: "Fixture read failed" }), { status: 400, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify(data), { headers: {
        "Content-Type": "application/json", "Content-Range": data.length ? `${offset}-${offset + data.length - 1}/${wanted.length}` : `*/${wanted.length}`,
      } });
    } },
  });
  const exports = {};
  runInNewContext(compiled, { exports, require(name) {
    if (name === "react") return { useMemo: (fn) => fn() };
    if (name === "@tanstack/react-query") return { useQuery: (value) => { options = value; return result ?? {}; } };
    if (name === "@/lib/supabase.client") return { requireSupabase: () => sb };
    if (name === "@/stores/auth/auth-store") return { useAuthStore: (fn) => fn({ profile }) };
    throw new Error(name);
  } });
  return { ...exports, calls, opts: (f) => { exports.useOperationsAuditLog(f); return options; },
    result: (data) => { result = data; }, fail: (value) => { fail = value; }, profile: (value) => { profile = value; } };
}

test("counted reads cross a 400-row cap and find the sole event beyond 1,000", async () => {
  const f = fixture(), cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const opts = f.opts(filter);
  try {
    const snapshot = await cache.fetchQuery(opts);
    assert.equal(snapshot.rows.length, 1001);
    const activity = f.calls.filter(x => x.table === "op_issue_activity");
    assert.deepEqual(activity.map(x => x.offset), [0, 400, 800]);
    assert.ok(activity.every(x => x.signal && x.order === "created_at.desc,id.desc"));
    f.result({ data: snapshot, isSuccess: true });
    assert.equal(f.useOperationsAuditLog({...filter, page: 40}).data.rows[0].id, "1");
    assert.equal(f.useOperationsAuditLog({...filter, search: "historical label"}).data.total, 1);
    assert.equal(f.useOperationsAuditLog({...filter, search: "unique oldest"}).data.rows[0].projectId, "p1");
    assert.equal(f.useOperationsAuditLog({...filter, projectId: "p2", search: "unique oldest"}).data.total, 0);
    assert.deepEqual(f.opts({...filter, projectId: "p1", page: 2, search: "new"}).queryKey, opts.queryKey);
    assert.equal(f.calls.filter(x => x.table === "op_issue_activity").length, 3);
  } finally { cache.clear(); }
});

test("actor stays server-filtered and change of profile never reuses the snapshot key", async () => {
  const f = fixture(), cache = new QueryClient();
  const old = f.opts({...filter, actorKey: "second"});
  try {
    const snapshot = await cache.fetchQuery(old);
    assert.equal(snapshot.rows.length, 500);
    assert.ok(snapshot.rows.every(r => r.actorKey === "second"));
    assert.ok(f.calls.filter(r => r.table === "op_issue_activity").every(r => r.actor === "second"));
    f.profile({ active: true, key: "different", role: "staff" });
    assert.notDeepEqual(f.opts({...filter, actorKey: "second"}).queryKey, old.queryKey);
    f.profile({ active: false, key: "different", role: "staff" });
    assert.equal(f.opts(filter).enabled, false);
  } finally { cache.clear(); }
});

test("page read failure is not rendered as no activity and Retry can recover", async () => {
  const f = fixture(), cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const opts = f.opts(filter);
  try {
    f.fail(true);
    await assert.rejects(cache.fetchQuery(opts), e => e.message === "Fixture read failed");
    f.result({ isError: true, data: undefined });
    assert.equal(f.useOperationsAuditLog(filter).data, undefined);
    f.fail(false);
    const data = await cache.fetchQuery(opts);
    assert.equal(data.rows.length, 1001);
    assert.match(read("operations-audit-log.tsx"), /role="alert"[\s\S]*?void refetch\(\)/);
  } finally { cache.clear(); }
});

test("rejects changing counts, duplicate page rows, and short reads rather than publishing a false total", async () => {
  const { readAuditPages } = fixture();
  const signal = new AbortController().signal;
  for (const page of [
    {count:3, data:[{id:"b"}], error:null},
    {count:2, data:[{id:"a"}], error:null},
    {count:2, data:[], error:null},
  ]) {
    await assert.rejects(readAuditPages(n => Promise.resolve(n === 0 ? {count:2, data:[{id:"a"}], error:null} : page), row => row.id, signal));
  }
});
