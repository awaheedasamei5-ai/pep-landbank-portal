import { strict as assert } from "node:assert";
import { test } from "node:test";
import { resolvePipelineContractRequest as resolve } from "../src/webnext/features/contracts/lib/contractRequestIssuance.ts";

const request = (overrides = {}) => ({
  id: "r1", leadId: "ours", status: "pending", requestedEstate: "nova-royal",
  contractGenerationId: null, generatedAt: null, ...overrides,
});

test("only the requested estate can be used for a known request", () => {
  assert.match(resolve([request()], "ours", "royal-palm").issue, /does not match/);
  assert.equal(resolve([request()], "ours", "nova-royal").issue, null);
});

test("older requests without an estate allow an explicit choice", () => {
  assert.equal(resolve([request({ requestedEstate: null })], "ours", "royal-palm").issue, null);
  assert.equal(resolve([request({ requestedEstate: null })], "ours", "nova-royal").issue, null);
});

test("requests from another lead do not affect issuance", () => {
  assert.deepEqual(resolve([request({ leadId: "theirs" })], "ours", "royal-palm"), { request: null, issue: null });
});

test("multiple pending requests block issuance", () => {
  assert.match(resolve([request(), request({ id: "r2" })], "ours", "nova-royal").issue, /multiple pending/);
});

test("a pending request takes precedence over a fulfilled request", () => {
  const older = request({ status: "fulfilled", id: "older", requestedEstate: "royal-palm" });
  assert.equal(resolve([older, request()], "ours", "nova-royal").request.id, "r1");
  assert.equal(resolve([older, request()], "ours", "nova-royal").issue, null);
});

test("a previously issued request cannot generate another document from the shortcut", () => {
  assert.match(resolve([request({ status: "fulfilled", generatedAt: "2026-12-13" })], "ours", "nova-royal").issue, /already been generated/);
});
