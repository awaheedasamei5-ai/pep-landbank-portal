const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve, dirname } = require("node:path");
const { createRequire } = require("node:module");
const ts = require("typescript");
const { createClient } = require("@supabase/supabase-js");

const modules = new Map();
function load(file) {
  if (modules.has(file)) return modules.get(file).exports;
  const mod = { exports: {} };
  modules.set(file, mod);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  });
  new Function("module", "exports", "require", outputText)(mod, mod.exports, id =>
    id.startsWith(".") ? load(resolve(dirname(file), id + ".ts")) : createRequire(file)(id));
  return mod.exports;
}
const { readLeavePlanRows } = load(resolve("src/webnext/features/leave/lib/readLeavePlanRows.ts"));
const { monthlyLeavePlan, createLeavePlanPdf } = load(resolve("src/webnext/features/leave/reports/leavePlanPdf.ts"));
const { mapLeaveRequestRow } = load(resolve("src/webnext/data/mappers.ts"));

const personal = { kind: "personal", key: "fixture-manager", name: "Fictional Manager" };
const team = { kind: "team" };
const staff = { kind: "personal", key: "fixture-staff", name: "Fictional Staff" };
const row = (id, owner, dates, status = "approved", more = {}) => ({
  id: String(id).padStart(5, "0"), agent_key: owner, agent_name: owner === personal.key ? personal.name : staff.name,
  dates, status, is_emergency: false, year: 2026, created_at: "2026-12-01T12:00:00Z",
  letter_text: "Private fictional letter ".repeat(100), decided_signature: "fictional signature ".repeat(50), ...more,
});
const records = [
  row(1, personal.key, ["2027-01-04"]), // stored year is deliberately not the PDF's calendar year
  row(2, personal.key, ["2026-12-31","2027-01-05"], "planned"),
  row(3, personal.key, ["2027-01-06"], "pending"),
  row(4, staff.key, ["2027-01-07"], "approved"),
  row(5, staff.key, ["2027-01-08"], "planned"),
  row(6, personal.key, ["2027-01-11"], "approved", { is_emergency: true }),
  row(7, staff.key, ["2027-01-12"], "declined"),
  row(8, staff.key, ["2027-01-13"], "rescheduled"),
  ...Array.from({ length: 993 }, (_, i) => row(i + 9, "other-fictional", ["2025-01-02"], i % 2 ? "planned" : "approved", { year: 2025 })),
];
const closures = [{ holidayDate: "2027-01-06" }];
const fields = "id,agent_key,agent_name,dates,status,is_emergency";
function fixture({ visible = records, cap = 250, fault } = {}) {
  const requests = [];
  let bytes = 0;
  const client = createClient("http://127.0.0.1:21981", "fictional-only", {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: async (input, init) => {
      const url = new URL(input);
      assert.equal(url.origin, "http://127.0.0.1:21981");
      assert.equal(url.pathname, "/rest/v1/leave_requests");
      assert.equal(init.method, "GET");
      const q = url.searchParams;
      const offset = +q.get("offset"), limit = +q.get("limit");
      const statuses = q.get("status")?.slice(4,-1).split(",");
      const owner = q.get("agent_key")?.slice(3);
      assert.equal(q.get("order"), "created_at.desc,id.asc");
      assert.equal(q.get("select"), fields);
      assert.equal(q.get("is_emergency"), "eq.false");
      assert.equal(q.has("year"), false);
      assert.equal(new Headers(init.headers).get("prefer"), "count=exact");
      const matching = visible.filter(r => statuses.includes(r.status) && !r.is_emergency && (!owner || r.agent_key === owner)).sort((a,b) => a.id.localeCompare(b.id));
      const data = matching.slice(offset, offset + Math.min(cap,limit)).map(r => Object.fromEntries(fields.split(",").map(k => [k,r[k]])));
      const response = fault?.({ offset, data, total: matching.length }) ?? { data, total: matching.length };
      const body = JSON.stringify(response.data);
      bytes += Buffer.byteLength(body);
      requests.push({ offset, owner, statuses, size: data.length });
      return new Response(body, { status: 200, headers: { "content-type": "application/json", "content-range": (response.data.length ? offset+"-"+(offset+response.data.length-1) : "*")+"/"+response.total } });
    }},
  });
  return { client, requests, bytes: () => bytes };
}
const expected = (rows, scope) => monthlyLeavePlan(rows.map(mapLeaveRequestRow), closures, 2027, scope, "2027-01-01");
for (const scope of [personal, staff, team]) test("export projection preserves exact PDF rows for " + (scope.key || scope.kind), async () => {
  // The Staff fixture simulates owner RLS; Management can see all.
  const visible = scope === staff ? records.filter(r => r.agent_key === staff.key) : records;
  const f = fixture({ visible, cap: 137 });
  const result = await readLeavePlanRows(f.client, scope);
  assert.deepEqual(monthlyLeavePlan(result, closures, 2027, scope, "2027-01-01"), expected(visible, scope));
  assert.ok(result.every(r => !("letterText" in r) && !("decidedSignature" in r)));
  if (scope.kind === "personal") {
    assert.equal(f.requests.length, 1);
    assert.equal(f.requests[0].owner, scope.key);
    assert.ok(result.every(r => r.agentKey === scope.key));
  } else {
    assert.ok(f.requests.length > 1);
    assert.ok(result.every(r => r.status !== "planned"));
  }
  const before = Buffer.byteLength(JSON.stringify(visible));
  assert.ok(f.bytes() < before);
  console.log("synthetic", scope.key || scope.kind, "full rows", visible.length, "projected", result.length, "payload bytes", before, f.bytes(), "pages", f.requests.length);
});
test("missing or repeated page and scope violations fail instead of returning a partial PDF", async () => {
  for (const fault of [
    ({offset,data,total}) => offset ? {data:[],total} : {data,total},
    ({offset,data,total}) => offset ? {data,total:total+1} : {data,total},
    ({offset,data,total}) => offset ? {data:data.map(r=>({...r,id:"00001"})),total} : {data,total},
  ]) {
    const f = fixture({cap:137,fault});
    await assert.rejects(readLeavePlanRows(f.client, team), /verified|completely/);
  }
  const f = fixture({ fault: ({data,total}) => ({data:data.map(r=>({...r,agent_key:"wrong-owner"})),total}) });
  await assert.rejects(readLeavePlanRows(f.client, personal), /verified/);
  assert.equal(f.requests.length,1);
  await assert.rejects(readLeavePlanRows(f.client,{kind:"personal",key:""}),/Sign-in/);
  assert.equal(f.requests.length,1);
});
test("empty personal read is a verified empty result", async () => {
  const f = fixture();
  assert.deepEqual(await readLeavePlanRows(f.client,{kind:"personal",key:"nobody"}),[]);
  assert.equal(f.requests.length,1);
});
test("the real PDF rendering preserves page content including cross-year and closure labels", async () => {
  const f=fixture();
  const fonts={regular:readFileSync("public/fonts/DejaVuSans-Dossier.ttf").toString("base64"),bold:readFileSync("public/fonts/DejaVuSans-Receipt-Bold.ttf").toString("base64")};
  const instant = new Date("2027-01-01T00:05:00Z");
  for (const scope of [personal,team]) {
    const baseline = createLeavePlanPdf(records.map(mapLeaveRequestRow),closures,2027,scope,fonts,instant);
    const result = createLeavePlanPdf(await readLeavePlanRows(f.client,scope),closures,2027,scope,fonts,instant);
    // PDF creation IDs can differ; compare the exact rendered page operators.
    assert.deepEqual(result.internal.pages,baseline.internal.pages);
    assert.match(Buffer.from(result.output("arraybuffer")).subarray(0,8).toString(),/^%PDF-/);
  }
});
