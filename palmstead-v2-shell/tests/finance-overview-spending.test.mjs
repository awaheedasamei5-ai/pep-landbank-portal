import assert from "node:assert/strict";
import test from "node:test";
import { approvedSpending } from "../src/app/(main)/dashboard/finance/_components/finance-overview-spending.ts";

const expenses = [
  { amount: 40, status: "approved", expense_date: "2026-12-08", category: "Supplies" },
  { amount: 80, status: "pending", expense_date: "2026-12-09", category: "Supplies" },
];
const retirements = [
  { id: "ret-1", advance_id: "adv-1", amount: 30, expense_date: "2026-12-10" },
  { id: "ret-2", advance_id: "adv-2", amount: 20, expense_date: "2026-12-11" },
];
const advances = [
  { id: "adv-1", request_id: "req-1" },
  { id: "adv-2", request_id: "req-2" },
];
const requests = [
  { id: "req-1", requester_id: "staff-1", category: "Transport" },
  { id: "req-2", requester_id: "staff-2", category: "Materials" },
];

test("recognized spending counts approved direct expenses and accepted retirements once", () => {
  const rows = approvedSpending(expenses, retirements, advances, requests);
  assert.equal(rows.reduce((sum, row) => sum + row.amount, 0), 90);
  assert.deepEqual(rows.map((row) => row.category), ["Supplies", "Request · Transport", "Request · Materials"]);
  assert.deepEqual(rows.map((row) => row.expenseDate), ["2026-12-08", "2026-12-10", "2026-12-11"]);
});

test("staff sees only retirements for requests they raised", () => {
  const rows = approvedSpending(expenses, retirements, advances, requests, "staff-1");
  assert.equal(rows.reduce((sum, row) => sum + row.amount, 0), 70);
  assert.equal(rows.filter((row) => row.source === "retired_request").length, 1);
});

test("missing request link fails closed instead of understating spending", () => {
  assert.throws(() => approvedSpending(expenses, retirements, advances, requests.slice(0, 1)), /no visible source request/);
});

