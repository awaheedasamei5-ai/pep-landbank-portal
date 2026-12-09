type CountedPage<T> = { data: T[] | null; count: number | null; error: { message: string } | null };

export async function readOperationsReportPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<CountedPage<T>>,
  identity: (row: T) => string,
  signal: AbortSignal,
) {
  const rows: T[] = [];
  const identities = new Set<string>();
  let expected: number | undefined;
  for (;;) {
    signal.throwIfAborted();
    const { data, count, error } = await fetchPage(rows.length, rows.length + 499);
    signal.throwIfAborted();
    if (error) throw new Error(error.message);
    if (!data || typeof count !== "number" || (expected !== undefined && expected !== count)) {
      throw new Error("The report data changed or could not be verified.");
    }
    expected = count;
    for (const row of data) {
      const key = identity(row);
      if (identities.has(key)) throw new Error("The report data changed while loading.");
      identities.add(key);
      rows.push(row);
    }
    if (rows.length === expected) return rows;
    if (!data.length || rows.length > expected) throw new Error("The report read was incomplete.");
  }
}

// Keep URL filters bounded, even for staff with years of assigned work.
export async function readOperationsReportBatches<T extends { id: string }>(
  ids: readonly string[],
  fetchPage: (ids: string[], from: number, to: number) => PromiseLike<CountedPage<T>>,
  signal: AbortSignal,
): Promise<T[]> {
  const keys = [...new Set(ids)].sort();
  const rows: T[] = [];
  for (let start = 0; start < keys.length; start += 75) {
    const batch = keys.slice(start, start + 75);
    rows.push(...await readOperationsReportPages((from, to) => fetchPage(batch, from, to), (row) => row.id, signal));
  }
  return rows;
}
