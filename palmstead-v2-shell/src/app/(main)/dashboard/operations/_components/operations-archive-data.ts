type CountedPage<T> = { data: T[] | null; count: number | null; error: unknown };
type Archived = { id: string; archived_at: string | null };
const READ_SIZE = 500;
const LOOKUP_SIZE = 75;
const DISPLAY_SIZE = 25;

export async function readArchivePages<T extends { id: string }>(
  read: (from: number, to: number) => PromiseLike<CountedPage<T>>,
  signal: AbortSignal,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expected: number | undefined;
  for (;;) {
    signal.throwIfAborted();
    const { data, count, error } = await read(rows.length, rows.length + READ_SIZE - 1);
    signal.throwIfAborted();
    if (error) throw error;
    if (!data || typeof count !== "number" || (expected !== undefined && expected !== count)) {
      throw new Error("Archive completeness could not be verified.");
    }
    expected = count;
    for (const row of data) {
      if (seen.has(row.id)) throw new Error("The archive changed while loading.");
      seen.add(row.id);
      rows.push(row);
    }
    if (rows.length === expected) return rows;
    if (!data.length || rows.length > expected) throw new Error("The archive read was incomplete.");
  }
}

export async function readArchiveLabels<T extends { id: string }>(
  ids: readonly string[],
  read: (keys: string[], from: number, to: number) => PromiseLike<CountedPage<T>>,
  signal: AbortSignal,
) {
  const rows: T[] = [];
  for (let i = 0; i < ids.length; i += LOOKUP_SIZE) {
    const keys = ids.slice(i, i + LOOKUP_SIZE);
    rows.push(...await readArchivePages((from, to) => read(keys, from, to), signal));
  }
  return rows;
}

export function isArchived<T extends Archived>(row: T): row is T & { archived_at: string } {
  return typeof row.archived_at === "string";
}

export function paginateArchive<T>(matches: T[], requestedPage: number) {
  const pageCount = Math.max(1, Math.ceil(matches.length / DISPLAY_SIZE));
  const page = Math.min(Math.max(requestedPage, 0), pageCount - 1);
  const offset = page * DISPLAY_SIZE;
  const end = Math.min(offset + DISPLAY_SIZE, matches.length);
  return { page, pageCount, start: matches.length ? offset + 1 : 0, end, total: matches.length, rows: matches.slice(offset, end) };
}
