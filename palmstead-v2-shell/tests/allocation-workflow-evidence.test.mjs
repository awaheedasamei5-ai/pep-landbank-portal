import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

const resolve = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "../../../data/mappers" && context.parentURL?.endsWith("/allocationWorkflowEvidence.ts")) {
      return { url: "data:text/javascript,export const mapAllocationRequestRow = row => row;", shortCircuit: true };
    }
    try { return next(specifier, context); } catch (error) {
      if (error.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && context.parentURL?.endsWith(".ts")) {
        return next(specifier + ".ts", context);
      }
      throw error;
    }
  },
});
test.after(() => resolve.deregister());
const { allocationHistory, allocationSuggestionKey, readAllocationQueue } = await import("../src/webnext/features/allocations/lib/allocationWorkflowEvidence.ts");

test("active conflicts are distinguishable from cancelled and archived history", () => {
  const pending = { id: "pending", status: "Pending" };
  const awaiting = { id: "awaiting", status: "Awaiting Authorization" };
  const allocated = { id: "issued", status: "Allocated" };
  const cancelled = { id: "cancelled", status: "Cancelled" };
  const archived = { id: "archived", status: "Pending", leadUnavailable: true };
  assert.deepEqual(allocationHistory([cancelled, pending]).active, [pending]);
  assert.deepEqual(allocationHistory([cancelled, archived]).open, []);
  assert.equal(allocationHistory([awaiting, pending]).conflict, true);
  assert.equal(allocationHistory([awaiting, allocated]).conflict, true);
  assert.equal(allocationHistory([allocated, cancelled, archived]).conflict, false);
  assert.deepEqual(allocationHistory([allocated, { ...allocated, id: "older" }]).allocated.map(row => row.id), ["issued", "older"]);
});

test("a plot selection cannot be reused against a refreshed alternative or unit plan", () => {
  const original = allocationSuggestionKey("A1,B1;A2,B2", ["Full Plot", "Half Plot"], ["A1", "B1"]);
  assert.equal(original, allocationSuggestionKey("A1,B1;A2,B2", ["Full Plot", "Half Plot"], ["A1", "B1"]));
  assert.notEqual(original, allocationSuggestionKey("A3,B3;A2,B2", ["Full Plot", "Half Plot"], ["A3", "B3"]));
  assert.notEqual(original, allocationSuggestionKey("A1,B1;A2,B2", ["Half Plot", "Full Plot"], ["A1", "B1"]));
  assert.notEqual(original, allocationSuggestionKey("A1,B1;A2,B2", ["Full Plot", "Half Plot"], ["A2", "B2"]));
  assert.notEqual(
    allocationSuggestionKey("A1,B1", ["Full Plot", "Half Plot"], ["A1", "B1"], "first-review"),
    allocationSuggestionKey("A1,B1", ["Full Plot", "Half Plot"], ["A1", "B1"], "later-review"),
  );
  assert.notEqual(
    allocationSuggestionKey("A1,B1", ["Full Plot", "Half Plot"], ["A1", "B1"], "same-review", "old-photo"),
    allocationSuggestionKey("A1,B1", ["Full Plot", "Half Plot"], ["A1", "B1"], "same-review", "replacement-photo"),
  );
});

function queryFixture({ fail = false, outside = false } = {}) {
  const offsets = [];
  const rows = Array.from({ length: 301 }, (_, i) => ({ id: "request-" + i, lead_id: i % 2 ? "a" : "b", status: "Pending" }));
  const client = {
    from(table) {
      assert.equal(table, "allocation_requests");
      let visible = rows;
      let start;
      return {
        select(fields, options) { assert.match(fields, /deleted_at/); assert.equal(options.count, "exact"); return this; },
        eq(field, lead) { assert.equal(field, "lead_id"); visible = outside ? rows : rows.filter(row => row.lead_id === lead); return this; },
        order() { return this; },
        range(from, to) { start = from; offsets.push(from); assert.equal(to - from + 1, 250); return this; },
        abortSignal(signal) {
          signal.throwIfAborted();
          return Promise.resolve(fail && start > 0 ? { error: "synthetic failure" } :
            { data: visible.slice(start, start + 73), count: visible.length });
        },
      };
    },
  };
  return { client, offsets };
}

test("verified allocation queue and exact lead check survive the API's page cap", async () => {
  const all = queryFixture();
  assert.equal((await readAllocationQueue(all.client, new AbortController().signal)).length, 301);
  assert.deepEqual(all.offsets, [0, 73, 146, 219, 292]);
  const own = queryFixture();
  const requests = await readAllocationQueue(own.client, new AbortController().signal, "a");
  assert.equal(requests.length, 150);
  assert.ok(requests.every(row => row.lead_id === "a"));
});

test("unavailable or out-of-scope requests cannot be presented as a complete queue", async () => {
  await assert.rejects(readAllocationQueue(queryFixture({ fail: true }).client, new AbortController().signal), /could not be verified/);
  await assert.rejects(readAllocationQueue(queryFixture({ outside: true }).client, new AbortController().signal, "a"), /could not be verified/);
});
