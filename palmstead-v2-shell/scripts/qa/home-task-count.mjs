import assert from "node:assert/strict";
import { test } from "node:test";
import { createClient } from "@supabase/supabase-js";
import { QueryClient } from "@tanstack/react-query";
import {
  homeOpenTaskCountKey,
  readHomeOpenTaskCount,
} from "../../src/app/(main)/dashboard/default/_components/home-task-count.ts";

const scope = { staffKey: "fictional.staff", start: "2026-12-29", until: "2027-01-04" };
const signal = new AbortController().signal;

function sdk(total, status = 200) {
  const requests = [];
  const client = createClient("https://example.invalid", "synthetic-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      requests.push({ url: new URL(input), ...init });
      return new Response(null, { status, headers: total === null ? {} : { "content-range": total === 0 ? "*/0" : `0-${total-1}/${total}` } });
    } },
  });
  return { client, requests };
}

test("SDK makes one count-only request with the same assignee and inclusive dates", async () => {
  const { client, requests } = sdk(3);
  assert.equal(await readHomeOpenTaskCount(client, scope, signal), 3);
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(request.url.pathname, "/rest/v1/op_todos");
  assert.deepEqual(Object.fromEntries(request.url.searchParams), {
    select: "id", assigned_to: "eq.fictional.staff", status: "eq.open",
    item_date: "lte.2027-01-04",
  });
  assert.deepEqual(request.url.searchParams.getAll("item_date"), ["gte.2026-12-29", "lte.2027-01-04"]);
  assert.equal(request.method, "HEAD");
  assert.match(new Headers(request.headers).get("prefer"), /count=exact/);
  assert.equal(request.signal, signal);
});

test("a verified empty window returns zero", async () => {
  assert.equal(await readHomeOpenTaskCount(sdk(0).client, scope, signal), 0);
});

test("a missing count and a failed read never return zero", async () => {
  for (const client of [sdk(null).client, sdk(null, 403).client]) {
    await assert.rejects(readHomeOpenTaskCount(client, scope, signal), /could not be verified/);
  }
});

test("missing assignee makes no request", async () => {
  const { client, requests } = sdk(3);
  await assert.rejects(readHomeOpenTaskCount(client, { ...scope, staffKey: "" }, signal), /scope/);
  assert.equal(requests.length, 0);
});

test("exact count can exceed the row download cap", async () => {
  assert.equal(await readHomeOpenTaskCount(sdk(1500).client, scope, signal), 1500);
});

test("cache is isolated by assignee and dates but invalidated with My Schedule", async () => {
  const cache = new QueryClient();
  const count = homeOpenTaskCountKey(scope);
  const register = ["myTodos", scope.staffKey, scope.start, scope.until];
  assert.notDeepEqual(count, homeOpenTaskCountKey({ ...scope, staffKey: "other" }));
  assert.notDeepEqual(count, homeOpenTaskCountKey({ ...scope, start: "2026-12-30" }));
  assert.notDeepEqual(count, homeOpenTaskCountKey({ ...scope, until: "2027-01-05" }));
  cache.setQueryData(count, 3);
  cache.setQueryData(register, [{ id: "fictional" }]);
  await cache.invalidateQueries({ queryKey: ["myTodos"] });
  assert.equal(cache.getQueryState(count).isInvalidated, true);
  assert.equal(cache.getQueryState(register).isInvalidated, true);
  cache.clear();
});
