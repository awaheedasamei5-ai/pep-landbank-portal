import { buildFinanceBudgetSourcePdf } from "../src/app/(main)/dashboard/finance/_components/approval-documents.ts";
import { collectBudgetExpenseRows } from "../src/app/(main)/dashboard/finance/_components/finance-budget-source-export.ts";
import assert from "node:assert/strict";
import test from "node:test";

const row = (index, reconciled = true) => ({
  source_kind: index % 2 ? "vendor" : "staff",
  source_id: `source-${index}`,
  expense_date: "2026-12-21",
  source_label: `Source ${index}`,
  source_reference: `REF-${index}`,
  amount: 10,
  reconciled,
});

test("the PDF source collector includes every page exactly once", async () => {
  const source = Array.from({ length: 421 }, (_, index) => row(index));
  const pages = [];
  const result = await collectBudgetExpenseRows(async (from, to) => {
    pages.push(from);
    return { rows: source.slice(from, to + 1), count: source.length };
  });
  assert.deepEqual(pages, [0, 200, 400]);
  assert.equal(result.length, source.length);
  assert.equal(result.at(-1).source_id, "source-420");
});

test("the PDF source collector rejects a changing count and duplicate source", async () => {
  const source = Array.from({ length: 205 }, (_, index) => row(index));
  await assert.rejects(
    collectBudgetExpenseRows(async (from, to) => ({
      rows: source.slice(from, to + 1),
      count: from ? 206 : 205,
    })),
    /changed during export/,
  );
  source[200] = source[0];
  await assert.rejects(
    collectBudgetExpenseRows(async (from, to) => ({
      rows: source.slice(from, to + 1),
      count: 205,
    })),
    /duplicate or invalid/,
  );
});

test("source PDF separates verified posting from withheld review rows", () => {
  const pdf = buildFinanceBudgetSourcePdf({
    budgetId: "budget-1",
    label: "Operations / Travel",
    year: 2026,
    fromMonth: 10,
    toMonth: 12,
    sourceKind: "all",
    rows: [row(0), row(1, false)],
  });
  const contents = pdf.output();
  assert.match(contents, /Budget expense sources/);
  assert.match(contents, /Operations \/ Travel/);
  assert.match(contents, /GHS 10\.00/);
  assert.match(contents, /Needs review/);
  assert.match(contents, /Withheld for review/);
  assert.match(contents, /source-0/);
  assert.match(contents, /source-1/);
});
