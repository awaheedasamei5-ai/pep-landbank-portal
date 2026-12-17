import test from "node:test";
import assert from "node:assert/strict";
import {
  parseContractCediToPesewas, resolveContractPayment, sameContractPayment,
} from "../src/webnext/features/contracts/lib/contractPaymentBasis.ts";

const row = (id, status, amount, patch = {}) => ({ id, status, amount, leadId: "alpha", ...patch });
const snapshot = (rows, leadPaidTotal, patch = {}) => ({
  leadId: "alpha", completeness: "verified", rows, leadPaidTotal, checkedAt: "2026-12-17T11:30:00.000Z", ...patch,
});
const ledger = (rows, paidTotal, snapshotPatch = {}, purpose) => resolveContractPayment({
  agreedTotal: "50000.22", leadId: "alpha", basis: { kind: "ledger", snapshot: snapshot(rows, paidTotal, snapshotPatch), purpose },
});
const manual = (paidAmount, patch = {}, leadId) => resolveContractPayment({
  agreedTotal: "50000.22", leadId, basis: { kind: "manual", paidAmount, ...patch },
});
const hold = (result, code) => assert.deepEqual(result, { kind: "review_required", code });

test("parses exact pesewas and rejects malformed, negative, sub-pesewa and unsafe inputs", () => {
  for (const [input, expected] of [[0,0],["0.01",1],["50.1",5010],[50000.22,5000022],["9999999999.99",999999999999]]) {
    assert.equal(parseContractCediToPesewas(input), expected);
  }
  for (const input of ["", "1e3", "123.456", -1, "1,000.01", "10000000000", NaN, Infinity, "+3", "₵12", null]) {
    assert.equal(parseContractCediToPesewas(input),null);
  }
});

test("only posted approvals count and preserve exact cents and partial balance", () => {
  const result = ledger([
    row("a","approved","1000.10"),row("b","approved",0.12),row("c","pending",900),row("d","voided",22000),
    row("e","declined",80),row("f","needs_correction",95),
  ],"1000.22");
  assert.equal(result.source,"approved-ledger");
  assert.equal(result.state,"partial");
  assert.equal(result.paidPesewas,100022);
  assert.equal(result.balancePesewas,4900000);
  assert.match(result.summary,/Finance records: GH₵1,000.22 recorded as a partial payment/);
});

test("zero requires a reconciled, verified, correctly scoped ledger snapshot", () => {
  assert.equal(ledger([],0).state,"unpaid");
  hold(ledger([],0,{completeness:"unverified"}),"ledger-unverified");
  hold(ledger([],0,{leadId:"other"}),"ledger-unverified");
  hold(ledger([],100),"ledger-mismatch");
  hold(ledger([],0,{checkedAt:"2026-02-30T09:00:00.000Z"}),"ledger-unverified");
});

test("refuses duplicate, other-client, ambiguous status and logically voided rows", () => {
  hold(ledger([row("dup","approved",100),row("dup","pending",100)],100),"ledger-unverified");
  hold(ledger([row("a","approved",100,{leadId:"beta"})],100),"ledger-unverified");
  hold(ledger([row("a",undefined,100)],100),"ledger-unverified");
  hold(ledger([row("a","approved",100,{voidedAt:"2026-12-16T09:00:00Z"})],100),"ledger-unverified");
  hold(ledger([row("a","approved",-100)],100),"ledger-unverified");
});

test("deposit and installment describe a partial amount only, while exact price proves full", () => {
  assert.equal(ledger([row("a","approved",12000)],12000,{},"deposit").state,"deposit");
  assert.equal(ledger([row("a","approved",12000)],12000,{},"installment").state,"installment");
  assert.equal(ledger([row("a","approved","50000.22")],"50000.22").state,"paid-in-full");
  hold(ledger([row("a","approved","50000.23")],"50000.23"),"overpaid");
  hold(manual("50000.22",{purpose:"deposit"}),"invalid-purpose");
  hold(manual("0",{purpose:"installment"}),"invalid-purpose");
});

test("manual new and existing amounts remain identified as unverified by Finance", () => {
  hold(manual(""),"invalid-manual-amount");
  hold(manual("4000",{},"alpha"),"manual-reason-required");
  const standalone = manual("10000.25",{purpose:"deposit"});
  assert.equal(standalone.source,"manual-standalone");
  assert.equal(standalone.paidPesewas,1000025);
  assert.match(standalone.summary,/not Finance verified.*GH₵10,000.25 recorded as a deposit/);
  const linked = manual("10000.26",{purpose:"installment",reason:"  Contract-only off-system payment  "},"alpha");
  assert.equal(linked.source,"manual-linked");
  assert.equal(linked.manualReason,"Contract-only off-system payment");
  assert.equal(linked.balancePesewas,3999996);
  assert.doesNotMatch(linked.summary,/off-system payment/);
});

test("the review key ignores ordering, checked time and pending rows, not changed approvals", () => {
  const a = row("a","approved",100);
  const b = row("b","approved",200);
  const reviewed = ledger([a,b],300);
  assert.ok(sameContractPayment(reviewed,ledger([b,row("c","pending",100),a],300,{checkedAt:"2026-12-17T11:31:00.000Z"})));
  assert.ok(!sameContractPayment(reviewed,ledger([b,row("a","voided",100)],200)));
  assert.ok(!sameContractPayment(reviewed,ledger([b,row("a","voided",100),row("replacement","approved",100)],300)));
  assert.ok(!sameContractPayment(reviewed,ledger([b,a],400)));
  assert.ok(!sameContractPayment(manual(300,{reason:"manual review"},"alpha"),reviewed));
});
