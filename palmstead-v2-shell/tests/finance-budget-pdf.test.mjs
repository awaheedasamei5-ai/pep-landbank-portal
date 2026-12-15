import assert from "node:assert/strict";
import test from "node:test";

import { buildFinanceBudgetPdf } from "../src/app/(main)/dashboard/finance/_components/approval-documents.ts";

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
};

test("budget PDF distinguishes commitment from receipt-backed expense", () => {
  const pdf = buildFinanceBudgetPdf(sample);
  const contents = pdf.output();
  assert.equal(pdf.getNumberOfPages(), 1);
  assert.match(contents, /\(Committed\) Tj/);
  assert.match(contents, /\(Receipt-backed expense\) Tj/);
  assert.match(contents, /\(Uncommitted\) Tj/);
  assert.match(contents, /\(GHS 120\.00\) Tj/);
  assert.match(contents, /\(GHS 25\.50\) Tj/);
  assert.match(contents, /\(GHS 880\.00\) Tj/);
  assert.match(contents, /Vendor, transport and payroll spending are excluded/);
});

test("budget PDF does not reveal restricted aggregates", () => {
  const pdf = buildFinanceBudgetPdf({ ...sample, committed: null, verifiedExpense: null });
  const contents = pdf.output();
  assert.equal((contents.match(/Not available to this role/g) ?? []).length, 3);
  assert.doesNotMatch(contents, /\(GHS 120\.00\) Tj|\(GHS 25\.50\) Tj/);
});

