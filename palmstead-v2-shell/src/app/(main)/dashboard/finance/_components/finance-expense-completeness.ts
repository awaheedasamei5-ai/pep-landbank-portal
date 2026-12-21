type ExpensePage<T> = {
  data: T[] | null;
  count: number | null;
  error: { message: string } | null;
};

/** Withhold financial totals when a register read is partial or changes mid-read. */
export async function readCompleteExpenseRows<T extends { id: string }>(
  loadPage: (from: number, to: number) => Promise<ExpensePage<T>>,
  pageSize = 200,
  maxRows = 5000,
): Promise<T[]> {
  const rows: T[] = [];
  const ids = new Set<string>();
  let expectedCount: number | null = null;
  for (let from = 0; ; from += pageSize) {
    const page = await loadPage(from, from + pageSize - 1);
    if (page.error) throw new Error(page.error.message);
    if (page.count === null || page.count < 0) throw new Error("Expense count is unavailable.");
    if (page.count > maxRows) throw new Error("The expense register exceeds the safe read limit. Use a narrower server report.");
    expectedCount ??= page.count;
    if (page.count !== expectedCount) throw new Error("The expense register changed while loading. Refresh and try again.");
    const batch = page.data ?? [];
    if (batch.length !== Math.min(pageSize, expectedCount - from))
      throw new Error("The expense register is incomplete. Refresh and try again.");
    for (const row of batch) {
      if (ids.has(row.id)) throw new Error("The expense register changed while loading. Refresh and try again.");
      ids.add(row.id);
      rows.push(row);
    }
    if (rows.length === expectedCount) return rows;
  }
}
