import { strict as assert } from "node:assert";
import { test } from "node:test";
import { contractDraftHref, resolveContractDraftResume, restoreContractPlots } from "../src/webnext/features/contracts/lib/contractDraftResume.ts";

const draft = { id: "d1", leadId: "buyer-a", createdBy: "owner" };
const buyerA = { id: "buyer-a", name: "Original buyer" };
const buyerB = { id: "buyer-b", name: "Different buyer" };

test("resume is bound to the saved client, regardless of lead order", () => {
  assert.deepEqual(resolveContractDraftResume([draft], [buyerB, buyerA], "d1", "owner"), { draft, lead: buyerA });
});

test("missing drafts, missing original clients and other authors are refused", () => {
  assert.equal(resolveContractDraftResume([], [buyerA], "d1", "owner"), null);
  assert.equal(resolveContractDraftResume([draft], [buyerB], "d1", "owner"), null);
  assert.equal(resolveContractDraftResume([draft], [buyerA], "d1", "someone-else"), null);
  assert.equal(resolveContractDraftResume([draft], [buyerA], "d1", ""), null);
  assert.equal(resolveContractDraftResume([{ ...draft, leadId: null }], [buyerA], "d1", "owner"), null);
});

test("resume link carries only its encoded draft ID, not a client or estate", () => {
  assert.equal(contractDraftHref("d1 & lead=buyer-b"), "/dashboard/contract-of-sale/generate?draft=d1%20%26%20lead%3Dbuyer-b");
});

test("both saved plot types and whole counts survive current Pipeline differences", () => {
  assert.deepEqual(restoreContractPlots({plotType:"Full Plot",noPlots:"2"},{plotType:"Half Plot",noPlots:0.5}),{plotType:"Full Plot",count:"2"});
  assert.deepEqual(restoreContractPlots({plotType:"Half Plot",noPlots:"3"},{plotType:"Full Plot",noPlots:1}),{plotType:"Half Plot",count:"3"});
  assert.deepEqual(restoreContractPlots({plotType:"invalid"},{plotType:"Half Plot",noPlots:0.5}),{plotType:"Half Plot",count:"1"});
  assert.deepEqual(restoreContractPlots({plotType:"Full Plot",noPlots:""},{plotType:"Half Plot",noPlots:0.5}),{plotType:"Full Plot",count:""});
});
