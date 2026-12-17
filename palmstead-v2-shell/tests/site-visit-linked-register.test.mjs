import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { visitRegisterReadiness, visitRegisterScope } from "../src/webnext/features/site-visits/lib/visitRegisterReadiness.ts";
const success = { isSuccess: true, isError: false, isPaused: false };
const waiting = { isSuccess: false, isError: false, isPaused: false };
const failed = { isSuccess: false, isError: true, isPaused: false };
const offline = { isSuccess: false, isError: false, isPaused: true };
test("linked register has no results or zero until both reads are ready", () => {
  assert.equal(visitRegisterReadiness(success, waiting), "loading");
  assert.equal(visitRegisterReadiness(waiting, success), "loading");
  assert.equal(visitRegisterReadiness(success, failed), "pipeline-error");
  assert.equal(visitRegisterReadiness(success, offline), "pipeline-error");
  assert.equal(visitRegisterReadiness(failed, success), "visit-error");
  assert.equal(visitRegisterReadiness(success, success), "ready");
  assert.equal(visitRegisterReadiness(success), "ready");
});
test("a new drilldown period, authorized staff filter or viewer gets a fresh filter scope", () => {
  const range = { from: "2026-11-01", to: "2026-11-30" };
  const original = visitRegisterScope("manager-a", "manager", range, "staff-a");
  assert.notEqual(original, visitRegisterScope("manager-a", "manager", { ...range, to: "2026-12-02" }, "staff-a"));
  assert.notEqual(original, visitRegisterScope("manager-a", "manager", range, "staff-b"));
  assert.notEqual(original, visitRegisterScope("manager-b", "manager", range, "staff-a"));
  assert.notEqual(original, visitRegisterScope("manager-a", "manager", null, null));
});
test("the view has scoped Retry and does not expose filtered cards or counts before readiness", () => {
  const src = readFileSync(new URL("../src/webnext/features/site-visits/screens/SiteVisitsScreen.tsx", import.meta.url), "utf8");
  assert.match(src, /pipelineRange && profile\?\.role === 'manager' \? urlFilters\.get\('agent'\) : null/);
  assert.match(src, /registerReady && filtered\.slice/);
  assert.match(src, /registerReady && filtered\.length === 0/);
  assert.match(src, /void attendedLeadOwners\.refetch\(\)\}>Retry linked visits/);
  assert.match(src, /visitClientPool\(v\.clientPool,v\.leadId\)==='personal'/);
});
