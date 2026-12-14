import assert from "node:assert/strict";
import test from "node:test";
import { completePendingCount, pendingReceiptCount } from "../src/app/(main)/dashboard/finance/_components/finance-overview-approvals.ts";

const receipts = [{ id: "receipt-1", advance_id: "advance-1" }, { id: "receipt-2", advance_id: "advance-2" }];
const advances = [{ id: "advance-1", request_id: "request-1" }, { id: "advance-2", request_id: "request-2" }];
const requests = [
  { id: "request-1", requester_id: "staff-1", category: "Travel" },
  { id: "request-2", requester_id: "staff-2", category: "Supplies" },
];

test("a manager sees both pending receipts while staff sees only their own request", () => {
  assert.equal(pendingReceiptCount(receipts, advances, requests), 2);
  assert.equal(pendingReceiptCount(receipts, advances, requests, "staff-1"), 1);
  assert.equal(pendingReceiptCount(receipts, advances, requests, "staff-3"), 0);
});

test("unlinked receipt fails closed instead of understating approval work", () => {
  assert.throws(() => pendingReceiptCount(receipts, advances, requests.slice(0, 1)), /no visible source request/);
});

test("provider count must be exact even when the pending queue is empty", () => {
  assert.equal(completePendingCount({ count: 0, error: null }), 0);
  assert.equal(completePendingCount({ count: 14, error: null }), 14);
  assert.throws(() => completePendingCount({ count: null, error: null }), /could not verify/);
  assert.throws(() => completePendingCount({ count: 1, error: new Error("offline") }), /could not verify/);
});
