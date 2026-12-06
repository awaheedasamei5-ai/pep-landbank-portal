type Page<T> = { data: T[] | null; count: number | null; error: unknown };
const chunk = 500;

export async function readVisitRegister<T>(
  read: (from: number, through: number) => PromiseLike<Page<T>>,
  key: (row: T) => string,
) {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expected: number | null = null;
  for (;;) {
    const reply = await read(rows.length, rows.length + chunk - 1);
    if (reply.error) throw reply.error;
    if (!Array.isArray(reply.data) || reply.count === null || (expected !== null && expected !== reply.count)) {
      throw new Error("The full register could not be verified.");
    }
    expected = reply.count;
    for (const row of reply.data) {
      const value = key(row);
      if (!value || seen.has(value)) throw new Error("The register changed while loading.");
      seen.add(value); rows.push(row);
    }
    if (rows.length === expected) return rows;
    if (rows.length > expected || reply.data.length === 0) throw new Error("The full register could not be verified.");
  }
}
