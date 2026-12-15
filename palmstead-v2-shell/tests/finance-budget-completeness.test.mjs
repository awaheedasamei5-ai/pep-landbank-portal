import {
  budgetCommitmentMap,
  budgetVerifiedExpenseMap,
  completeBudgetRows,
} from "../src/app/(main)/dashboard/finance/_components/finance-budget-completeness.ts";
import assert from "node:assert/strict";
import test from "node:test";

test("budget totals only use a complete authorized response", () => {
  const rows = Array.from({ length: 1_000 }, (_, i) => ({ id: i }));
  assert.equal(completeBudgetRows({ data: rows, count: 1_000, error: null }).length, 1_000);
  assert.throws(() => completeBudgetRows({ data: rows, count: 1_001, error: null }), /could not verify/);
  assert.throws(() => completeBudgetRows({ data: [], count: null, error: null }), /could not verify/);
  assert.throws(() => completeBudgetRows({ data: [], count: 0, error: Error("offline") }), /could not verify/);
});

test("budget commitments reject malformed and duplicate aggregate rows", () => {
  const figures = budgetCommitmentMap([
    { budget_id: "a", committed: "125.50" },
    { budget_id: "b", committed: 0 },
  ]);
  assert.equal(figures.a, 125.5);
  assert.equal(figures.b, 0);
  assert.equal(Object.hasOwn(figures, "c"), false);
  assert.throws(() => budgetCommitmentMap([{ budget_id: "a", committed: -1 }]), /could not be verified/);
  assert.throws(
    () =>
      budgetCommitmentMap([
        { budget_id: "a", committed: 1 },
        { budget_id: "a", committed: 2 },
      ]),
    /could not be verified/,
  );
  assert.throws(() => budgetCommitmentMap([{ budget_id: "a", committed: "" }]), /could not be verified/);
  assert.throws(() => budgetCommitmentMap([{ budget_id: "a", committed: "99999999999999999.00" }]), /could not be verified/);
});

test("receipt-backed expense totals are complete and reject duplicates", () => {
  const rows = completeBudgetRows({
    data: [{ budget_id: "a", verified_expense: "75.25" }],
    count: 1,
    error: null,
  });
  assert.equal(budgetVerifiedExpenseMap(rows).a, 75.25);
  assert.throws(() => budgetVerifiedExpenseMap([{ budget_id: "a", verified_expense: "unknown" }]), /could not be verified/);
  assert.throws(() => budgetVerifiedExpenseMap([
    { budget_id: "a", verified_expense: 1 },
    { budget_id: "a", verified_expense: 2 },
  ]), /could not be verified/);
});

