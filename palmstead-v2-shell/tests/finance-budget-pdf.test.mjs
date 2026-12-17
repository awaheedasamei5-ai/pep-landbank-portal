import { buildFinanceBudgetPdf } from "../src/app/(main)/dashboard/finance/_components/approval-documents.ts";
import assert from "node:assert/strict";
import test from "node:test";

const sample = {
  id: "21111111-2222-4333-8444-555555555551",
  department: "Operations",
  category: "Travel",
  fiscal_year: 2026,
  revision: 1,
  amount: 1000,
  status: "active",
  reason: "Approved annual travel plan",
  activated_at: "2026-01-02T10:00:00Z",
  committed: 120,
  verifiedExpense: 25.5,
  monthlyPlan: [100.01, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 99.99],
};

test("budget PDF distinguishes commitment from receipt-backed expense", () => {
  const pdf = buildFinanceBudgetPdf(sample);
  const contents = pdf.output();
  assert.ok(pdf.getNumberOfPages() <= 2);
  assert.match(contents, /\(Committed\) Tj/);
  assert.match(contents, /\(Receipt-backed expense\) Tj/);
  assert.match(contents, /\(Uncommitted\) Tj/);
  assert.match(contents, /\(GHS 120\.00\) Tj/);
  assert.match(contents, /\(GHS 25\.50\) Tj/);
  assert.match(contents, /\(GHS 880\.00\) Tj/);
  assert.match(contents, /Vendor, transport and payroll spending are excluded/);
  assert.match(contents, /Monthly distribution/);
  assert.match(contents, /\(Jan\) Tj/);
  assert.match(contents, /\(Dec\) Tj/);
  assert.match(contents, /\(GHS 100\.01\) Tj/);
  assert.match(contents, /\(GHS 99\.99\) Tj/);
});

test("budget PDF does not reveal restricted aggregates", () => {
  const pdf = buildFinanceBudgetPdf({ ...sample, committed: null, verifiedExpense: null, monthlyPlan: null });
  const contents = pdf.output();
  assert.equal((contents.match(/Not available to this role/g) ?? []).length, 3);
  assert.doesNotMatch(contents, /\(GHS 120\.00\) Tj|\(GHS 25\.50\) Tj/);
  assert.match(contents, /No authorized monthly distribution is available/);
});

test("budget PDF flags an unreconciled receipt instead of printing a spend figure", () => {
  const contents = buildFinanceBudgetPdf({ ...sample, expenseIssue: true, verifiedExpense: null }).output();
  assert.match(contents, /Posting needs review/);
  assert.doesNotMatch(contents, /\(GHS 25\.50\) Tj/);
});

