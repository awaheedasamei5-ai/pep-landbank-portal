type CountedPage<T> = { data: T[] | null; count: number | null; error: { message: string } | null };

export async function readVerifiedProjectPages<T>(
  fetchPage: (from: number, to: number) => PromiseLike<CountedPage<T>>,
  key: (row: T) => string,
  signal: AbortSignal,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expected: number | undefined;
  for (;;) {
    signal.throwIfAborted();
    const { data, count, error } = await fetchPage(rows.length, rows.length + 499);
    signal.throwIfAborted();
    if (error || !data || typeof count !== "number" || (expected !== undefined && count !== expected)) {
      throw new Error("Project work could not be verified. Retry to load it again.");
    }
    expected = count;
    for (const row of data) {
      const id = key(row);
      if (seen.has(id)) throw new Error("Project work changed while loading. Retry to load it again.");
      seen.add(id);
      rows.push(row);
    }
    if (rows.length === expected) return rows;
    if (!data.length || rows.length > expected) throw new Error("Project work did not load completely.");
  }
}

export async function readProjectRelationships<T>(
  ids: readonly string[],
  fetchPage: (ids: string[], from: number, to: number) => PromiseLike<CountedPage<T>>,
  key: (row: T) => string,
  signal: AbortSignal,
) {
  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += 75) batches.push(ids.slice(i, i + 75));
  const rows: T[] = [];
  for (let i = 0; i < batches.length; i += 2) {
    const pages = await Promise.all(batches.slice(i, i + 2).map((batch) =>
      readVerifiedProjectPages((from, to) => fetchPage(batch, from, to), key, signal),
    ));
    for (const page of pages) rows.push(...page);
  }
  return rows;
}
