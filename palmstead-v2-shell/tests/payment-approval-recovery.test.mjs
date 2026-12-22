import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPaymentApproval } from "../src/app/(main)/dashboard/finance/_components/payment-approval-recovery.ts";

const target = { id: "payment-a", leadId: "lead-a" };
const row = { id: "payment-a", lead_id: "lead-a" };
test("recovery reads only the exact payment and reports its observed status", async () => {
  for (const [status, expected] of [["approved", "approved"], ["pending", "pending"], ["voided", "changed"],
    ["declined", "changed"], ["needs_correction", "changed"]]) {
    let calls = 0;
    assert.equal(await checkPaymentApproval(target, async (...keys) => {
      calls++;
      assert.deepEqual(keys, ["payment-a", "lead-a"]);
      return { data: { ...row, status }, error: null };
    }), expected);
    assert.equal(calls, 1);
  }
});

test("missing, unrelated, unrecognized and unreadable rows do not confirm posting", async () => {
  for (const data of [null, { ...row, id: "other", status: "approved" },
    { ...row, lead_id: "other", status: "approved" }, { ...row, status: "new" }]) {
    assert.equal(await checkPaymentApproval(target, async () => ({ data, error: null })), "unknown");
  }
  assert.equal(await checkPaymentApproval(target, async () => ({ data: { ...row, status: "approved" }, error: "offline" })), "unknown");
  assert.equal(await checkPaymentApproval(target, async () => { throw Error("offline"); }), "unknown");
  assert.equal(await checkPaymentApproval({ ...target, id: "" }, () => assert.fail("No read without exact ID")), "unknown");
});
