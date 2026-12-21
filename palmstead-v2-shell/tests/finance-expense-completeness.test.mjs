import assert from "node:assert/strict";
import test from "node:test";
import { readCompleteExpenseRows } from "../src/app/(main)/dashboard/finance/_components/finance-expense-completeness.ts";

test("expense totals include records beyond the old 300-row cap", async () => {
  const source = Array.from({ length: 425 }, (_, index) => ({ id: `expense-${index}`, amount: 1 }));
  const rows = await readCompleteExpenseRows(async (from, to) => ({
    data: source.slice(from, to + 1), count: source.length, error: null,
  }));
  assert.equal(rows.length, 425);
  assert.equal(rows.reduce((total, row) => total + row.amount, 0), 425);
});

test("incomplete and changing expense pages fail instead of showing an understated total", async () => {
  const source = Array.from({ length: 205 }, (_, index) => ({ id: `expense-${index}` }));
  await assert.rejects(readCompleteExpenseRows(async (from, to) => ({
    data: source.slice(from, to + 1), count: from ? 206 : 205, error: null,
  })), /changed/);
  await assert.rejects(readCompleteExpenseRows(async (from, to) => ({
    data: source.slice(from, to + 1).filter((_, index) => from === 0 || index !== 0), count: 205, error: null,
  })), /incomplete/);
  source[204] = source[0];
  await assert.rejects(readCompleteExpenseRows(async (from, to) => ({
    data: source.slice(from, to + 1), count: 205, error: null,
  })), /changed/);
});
