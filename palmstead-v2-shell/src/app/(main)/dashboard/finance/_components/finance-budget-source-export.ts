export type BudgetExpenseLine = {
  source_kind: "staff" | "vendor";
  source_id: string;
  expense_date: string;
  source_label: string;
  source_reference: string | null;
  amount: number;
  reconciled: boolean;
};

export type BudgetExpensePage = { rows: BudgetExpenseLine[]; count: number };

const exportPageSize = 200;
const maximumRows = 10_000;

export async function collectBudgetExpenseRows(
  readPage: (from: number, to: number) => Promise<BudgetExpensePage>,
): Promise<BudgetExpenseLine[]> {
  const rows: BudgetExpenseLine[] = [];
  const seen = new Set<string>();
  let expectedCount: number | null = null;

  do {
    const page = await readPage(rows.length, rows.length + exportPageSize - 1);
    if (!Number.isSafeInteger(page.count) || page.count < 0 || page.count > maximumRows) {
      throw new Error(
        `The register is too large or could not be counted. Export at most ${maximumRows} rows at a time.`,
      );
    }
    expectedCount ??= page.count;
    if (
      page.count !== expectedCount ||
      page.rows.length > exportPageSize ||
      page.rows.length !== Math.min(exportPageSize, expectedCount - rows.length)
    ) {
      throw new Error("The source register changed during export. Refresh and try again.");
    }
    for (const row of page.rows) {
      const key = `${row.source_kind}:${row.source_id}`;
      if (seen.has(key) || !Number.isFinite(Number(row.amount)) || Number(row.amount) < 0) {
        throw new Error("The source register contains duplicate or invalid rows. No PDF was saved.");
      }
      seen.add(key);
      rows.push(row);
    }
  } while (rows.length < (expectedCount ?? 0));

  return rows;
}
