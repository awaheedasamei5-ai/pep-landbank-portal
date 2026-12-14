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

test("the Pipeline shortcut blocks delivery when the most recent request was closed by an allocation change", () => {
  const closed = request({ id: "closed", status: "allocation_reversed" });
  assert.match(resolve([closed], "ours", "nova-royal").issue, /Confirm the replacement plot/);
});

test("a fresh pending request takes precedence over a closed allocation request", () => {
  const closed = request({ id: "closed", status: "allocation_reversed", requestedEstate: "royal-palm" });
  const result = resolve([closed, request()], "ours", "nova-royal");
  assert.equal(result.request.id, "r1");
  assert.equal(result.issue, null);
});

const { resolveContractRequestPreview } = await import("../src/webnext/features/contracts/lib/contractRequestIssuance.ts");
const leads = [{ id: "ours", name: "Example Buyer" }, { id: "other", name: "Unrelated Buyer" }];

test("preview opens only the selected request's actual client and estate", () => {
  const wanted = request({ id: "requested", leadId: "ours" });
  const unrelated = request({ id: "unrelated", leadId: "other", requestedEstate: "royal-palm" });
  assert.deepEqual(resolveContractRequestPreview([unrelated, wanted], leads, "requested"), { request: wanted, lead: leads[0] });
});

test("preview refuses an unseen request, unseen client, or closed request", () => {
  assert.equal(resolveContractRequestPreview([], leads, "r1"), null);
  assert.equal(resolveContractRequestPreview([request()], [leads[1]], "r1"), null);
  for (const status of ["allocation_reversed", "fulfilled"]) {
    assert.equal(resolveContractRequestPreview([request({ status })], leads, "r1"), null);
  }
  assert.equal(resolveContractRequestPreview([request({ contractGenerationId: "exists" })], leads, "r1"), null);
});

test("preview supports legacy requests with no estate without guessing", () => {
  const legacy = request({ requestedEstate: null });
  assert.deepEqual(resolveContractRequestPreview([legacy], leads, "r1"), { request: legacy, lead: leads[0] });
});

const { contractRequestPreviewHref, pipelineContractPreviewHref } = await import("../src/webnext/features/contracts/lib/contractRequestIssuance.ts");

test("Pipeline preview only links one pending request for the active client", () => {
  const current = request({ id: "request & fixture" });
  const other = request({ leadId: "theirs" });
  const url = "/dashboard/contract-of-sale/generate?request=request%20%26%20fixture";
  assert.equal(pipelineContractPreviewHref([other, current], "ours"), url);
  assert.equal(contractRequestPreviewHref(current), url);
  assert.equal(pipelineContractPreviewHref([other], "ours"), null);
  assert.equal(pipelineContractPreviewHref([current, request()], "ours"), null);
});

test("Pipeline never links an issued, fulfilled or allocation-reversed request", () => {
  for (const closed of [
    request({ contractGenerationId: "issued" }), request({ status: "fulfilled" }),
    request({ status: "allocation_reversed" }),
  ]) {
    assert.equal(contractRequestPreviewHref(closed), null);
    assert.equal(pipelineContractPreviewHref([closed], "ours"), null);
  }
});
