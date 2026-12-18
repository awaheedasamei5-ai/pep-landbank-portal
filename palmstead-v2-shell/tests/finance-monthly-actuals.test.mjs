import assert from "node:assert/strict";
import { test } from "node:test";
import { checkedMonthlyActuals, periodTotals } from "../src/app/(main)/dashboard/finance/_components/finance-monthly-actuals.ts";

const month = (number, overrides = {}) => ({
  budget_id: "budget-1", month_number: number, plan_amount: 100,
  staff_receipt_amount: 20, vendor_bill_amount: 30,
  staff_receipt_count: 1, vendor_bill_count: 1,
  unreconciled_staff_count: 0, unreconciled_vendor_count: 0, ...overrides,
});

test("monthly totals count each posted source once and calculate plan less actual", () => {
  const rows = checkedMonthlyActuals(Array.from({ length: 12 }, (_, index) => month(index + 1)), ["budget-1"]);
  assert.deepEqual(periodTotals(rows["budget-1"].slice(0, 3)),
    { plan: 300, staff: 60, vendor: 90, actual: 150, variance: 150 });
});

test("incomplete months and duplicate source rows cannot reach the report", () => {
  assert.throws(() => checkedMonthlyActuals([month(1)], ["budget-1"]), /incomplete/i);
  assert.throws(() => checkedMonthlyActuals([month(1), month(1)], ["budget-1"]), /duplicate/i);
});

test("a posting mismatch blocks affected actual and variance", () => {
  const raw = Array.from({ length: 12 }, (_, index) => month(index + 1));
  raw[0] = month(1, { staff_receipt_amount: null, unreconciled_staff_count: 1 });
  const checked = checkedMonthlyActuals(raw, ["budget-1"]);
  assert.deepEqual(periodTotals(checked["budget-1"].slice(0, 2)),
    { plan: 200, staff: null, vendor: 60, actual: null, variance: null });
  assert.throws(() => checkedMonthlyActuals(raw.map((r) => ({ ...r, staff_receipt_amount: 20 })), ["budget-1"]), /disagrees/i);
});

