import assert from "node:assert/strict";
import test from "node:test";
import { buildFinanceBudgetVariancePdf } from "../src/app/(main)/dashboard/finance/_components/approval-documents.ts";

const months = Array.from({ length: 12 }, (_, index) => ({
  budget_id: "budget-1", month_number: index + 1, plan_amount: 100,
  staff_receipt_amount: index === 11 ? null : 20,
  vendor_bill_amount: 30, staff_receipt_count: 1, vendor_bill_count: 1,
  unreconciled_staff_count: index === 11 ? 1 : 0, unreconciled_vendor_count: 0,
}));

test("variance PDF includes source breakdown, monthly figures and an explicit review gap", () => {
  const pdf = buildFinanceBudgetVariancePdf({
    period: "year", monthStart: 1, monthEnd: 12, year: "2026",
    department: "Operations", category: "Travel",
    rows: [{ department: "Operations", category: "Travel", fiscalYear: 2026, revision: 1, months }],
  });
  const contents = pdf.output();
  assert.equal(pdf.getNumberOfPages(), 2);
  assert.match(contents, /Budget variance/);
  assert.match(contents, /approved vendor bills matched to active budgets/);
  assert.match(contents, /bills without an active budget match are excluded/);
  assert.match(contents, /\(Staff\) Tj/);
  assert.match(contents, /\(Vendor\) Tj/);
  assert.match(contents, /\(Variance\) Tj/);
  assert.match(contents, /1 staff, 0 vendor/);
  assert.match(contents, /Review/);
  assert.doesNotMatch(contents, /GHS 240\.00/);
});

