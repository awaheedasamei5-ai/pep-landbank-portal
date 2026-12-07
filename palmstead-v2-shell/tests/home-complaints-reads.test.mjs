import test from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { countOpenComplaints, homeComplaintKey, listOpenComplaints, readComplaintById } from "../src/webnext/features/complaints/lib/complaintReads.ts";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const row = (n, agent_key, owner, status) => ({ id: id(n), agent_key, owner, status, name: "Fixture", category: null, created_at: null });
const signal = new AbortController().signal;

function fixture(viewer) {
  const rows = [
    ...Array.from({ length: 1050 }, (_, i) => row(i + 10, "alex", null, "Resolved")),
    row(4, "casey", null, "Open"), row(3, "casey", "alex", "Open"),
    row(2, "alex", "alex", "Open"), row(1, "alex", null, null),
  ];
  const requests = [];
  let fail = false;
  const client = createClient("https://fixtures.invalid", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, options) => {
      const p = new URL(url).searchParams;
      const method = options?.method;
      requests.push({ p, method });
      assert.equal(new URL(url).pathname, "/rest/v1/complaints");
      if (fail) return Response.json({ message: "Fixture offline", code: "OFFLINE" }, { status: 400 });
      let allowed = viewer === "manager" ? rows : rows.filter((r) => r.agent_key === viewer || r.owner === viewer);
      if (p.has("id")) {
        assert.match(p.get("id"), /^eq\./);
        allowed = allowed.filter((r) => `eq.${r.id}` === p.get("id"));
      }
      if (p.get("or")?.includes("status.neq.Resolved")) {
        assert.match(p.get("or"), /status\.is\.null/);
        if (viewer !== "manager") assert.equal(p.get("or"), `(and(or(agent_key.eq."${viewer}",owner.eq."${viewer}"),or(status.neq.Resolved,status.is.null)))`);
        allowed = allowed.filter((r) => r.status !== "Resolved");
      }
      const offset = Number(p.get("offset") ?? 0);
      const result = allowed.slice(offset, offset + Math.min(2, Number(p.get("limit") ?? 1000)));
      const headers = { "content-range": result.length ? `${offset}-${offset + result.length - 1}/${allowed.length}` : `*/${allowed.length}` };
      return method === "HEAD" ? new Response(null, { headers }) : Response.json(result, { headers });
    } },
  });
  return { client, requests, rows, fail: () => { fail = true; } };
}

test("count and paged list use only scoped open rows; assignment and legacy null status are represented", async () => {
  const staff = fixture("alex");
  assert.equal(await countOpenComplaints(staff.client, "alex", false, signal), 3);
  assert.equal(staff.requests[0].method, "HEAD");
  assert.deepEqual((await listOpenComplaints(staff.client, "alex", false, signal)).map((r) => r.id), [id(3), id(2), id(1)]);
  assert.equal(staff.requests.length, 3);
  assert.equal(staff.requests[2].p.get("offset"), "2");
  assert.equal(staff.requests[2].p.get("order"), "created_at.desc.nullslast,id.desc");
  assert.equal(staff.requests[2].p.get("select"), "id,name,category,status,created_at");
  const mgmt = fixture("manager");
  assert.equal(await countOpenComplaints(mgmt.client, "manager", true, signal), 4);
  assert.equal((await listOpenComplaints(mgmt.client, "manager", true, signal)).length, 4);
  const other = fixture("nobody");
  assert.equal(await countOpenComplaints(other.client, "nobody", false, signal), 0);
  assert.deepEqual(await listOpenComplaints(other.client, "nobody", false, signal), []);
});

test("old assigned case is looked up by exact scoped ID, denied and failed are distinct", async () => {
  const f = fixture("alex");
  assert.equal((await readComplaintById(f.client, "alex", false, id(3), signal)).id, id(3));
  assert.equal(f.requests[0].p.get("or"), '(agent_key.eq."alex",owner.eq."alex")');
  assert.equal(await readComplaintById(f.client, "alex", false, id(4), signal), null);
  assert.equal(await readComplaintById(f.client, "alex", false, 'not-a-record', signal), null);
  assert.equal(f.requests.length, 2);
  f.fail();
  await assert.rejects(readComplaintById(f.client, "alex", false, id(3), signal), { code: "OFFLINE" });
  await assert.rejects(countOpenComplaints(f.client, "alex", false, signal));
});

test("existing complaint invalidation refreshes Home count and list after resolution", async () => {
  const f = fixture("alex");
  const cache = new QueryClient();
  const opts = [
    { queryKey: homeComplaintKey("count", "alex", false), queryFn: () => countOpenComplaints(f.client, "alex", false, signal) },
    { queryKey: homeComplaintKey("list", "alex", false), queryFn: () => listOpenComplaints(f.client, "alex", false, signal) },
  ];
  await Promise.all(opts.map((o) => cache.fetchQuery({ ...o, staleTime: 60_000 })));
  const stop = opts.map((o) => new QueryObserver(cache, { ...o, staleTime: 60_000 }).subscribe(() => {}));
  try {
    f.rows.find((r) => r.id === id(3)).status = "Resolved";
    await cache.invalidateQueries({ queryKey: ["complaints"] });
    assert.equal(cache.getQueryData(opts[0].queryKey), 2);
    assert.deepEqual(cache.getQueryData(opts[1].queryKey).map((r) => r.id), [id(2), id(1)]);
    f.rows.find((r) => r.id === id(4)).owner = "alex";
    await cache.invalidateQueries({ queryKey: ["complaints"] });
    assert.equal(cache.getQueryData(opts[0].queryKey), 3);
    assert.deepEqual(cache.getQueryData(opts[1].queryKey).map((r) => r.id), [id(4), id(2), id(1)]);
  } finally {
    stop.forEach((s) => s());
    cache.clear();
  }
});
