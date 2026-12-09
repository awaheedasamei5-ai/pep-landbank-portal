type ReportPage<T> = { data: T[] | null; error: { message: string } | null; count: number | null };

export async function allPages<T>(
  source: string,
  keyOf: (row: T) => string,
  make: (from: number, to: number, count: boolean) => PromiseLike<ReportPage<T>>,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  do {
    const { data, error, count } = await make(rows.length, rows.length + 999, true);
    if (error) throw new Error(`Could not read ${source}: ${error.message}`);
    if (count === null) throw new Error(`Could not verify a complete ${source} list. Retry the report.`);
    if (total !== null && count !== total) throw new Error(`${source} changed while loading. Retry the report.`);
    total = count;
    if (!data || (!data.length && rows.length < total) || rows.length + data.length > total) {
      throw new Error(`Could not verify a complete ${source} list. Retry the report.`);
    }
    for (const row of data) {
      const key = keyOf(row);
      if (seen.has(key)) throw new Error(`${source} changed while loading. Retry the report.`);
      seen.add(key);
      rows.push(row);
    }
  } while (rows.length < total);
  return rows;
}

// Keep IN filters within practical URL lengths. Allow two chunks per reader in
// flight, rather than serially blocking independent evidence reads.
export async function readByIds<T>(ids: string[], read: (chunk: string[]) => Promise<T[]>): Promise<T[]> {
  const rows: T[] = [];
  for (let offset = 0; offset < ids.length; offset += 200) {
    const next = [ids.slice(offset, offset + 100), ids.slice(offset + 100, offset + 200)].filter((chunk) => chunk.length);
    for (const page of await Promise.all(next.map(read))) rows.push(...page);
  }
  return rows;
}

