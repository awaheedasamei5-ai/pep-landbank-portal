// Keep the recent register bounded without making history inaccessible.
export const MONTHLY_REGISTER_PAGE_SIZE = 50;
export type RegisterCursor = { id: string; created_at: string };
type RegisterChunk<T> = { data: T[] | null; count: number | null; error: unknown };
export type RegisterPage<T> = { rows: T[]; olderCount: number; next: RegisterCursor | null };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/;
function stamp(value: string): number {
  const match = timestamp.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) throw new Error("A schedule date could not be verified.");
  return Date.parse(value) * 1000 + Number((match[1] ?? "").padEnd(6, "0").slice(3));
}
function verifyCursor(value: unknown): asserts value is RegisterCursor {
  if (
    !value ||
    typeof value !== "object" ||
    !("id" in value) ||
    typeof value.id !== "string" ||
    !uuid.test(value.id) ||
    !("created_at" in value) ||
    typeof value.created_at !== "string"
  )
    throw new Error("A schedule ID could not be verified.");
  stamp(value.created_at);
}
function after(row: RegisterCursor, cursor: RegisterCursor) {
  const a = stamp(row.created_at),
    b = stamp(cursor.created_at);
  return a < b || (a === b && row.id.toLowerCase() > cursor.id.toLowerCase());
}
export function monthlyRegisterCursorFilter(cursor: RegisterCursor): string {
  verifyCursor(cursor);
  return `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.gt.${cursor.id})`;
}
export async function readMonthlyRegisterPage<T extends RegisterCursor>(
  load: (after: RegisterCursor | null, limit: number) => Promise<RegisterChunk<T>>,
  start: RegisterCursor | null,
  signal?: AbortSignal,
  pageSize = MONTHLY_REGISTER_PAGE_SIZE,
): Promise<RegisterPage<T>> {
  if (start) verifyCursor(start);
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MONTHLY_REGISTER_PAGE_SIZE)
    throw new Error("Invalid register page.");
  const rows: T[] = [];
  const seen = new Set<string>();
  let expected: number | null = null,
    cursor = start;
  while (rows.length < pageSize) {
    if (signal?.aborted) throw new Error("The schedule register read was cancelled.");
    const limit = pageSize - rows.length;
    const result = await load(cursor, limit);
    if (signal?.aborted) throw new Error("The schedule register read was cancelled.");
    if (result.error) throw result.error;
    if (result.count === null || !Number.isSafeInteger(result.count) || result.count < 0 || !Array.isArray(result.data))
      throw new Error("The schedule count could not be verified.");
    expected ??= result.count;
    if (result.count !== expected - rows.length) throw new Error("Schedules changed while loading. Retry to refresh.");
    if (result.data.length > limit || result.data.length > result.count || (!result.data.length && result.count > 0))
      throw new Error("The schedule page is incomplete. Retry to refresh.");
    for (const row of result.data) {
      verifyCursor(row);
      if (seen.has(row.id) || (cursor && !after(row, cursor)))
        throw new Error("The schedule order changed. Retry to refresh.");
      seen.add(row.id);
      rows.push(row);
      cursor = { id: row.id, created_at: row.created_at };
    }
    if (result.count === result.data.length) break;
  }
  const olderCount = (expected ?? 0) - rows.length;
  return { rows, olderCount, next: olderCount > 0 ? cursor : null };
}

// A partial relation must never masquerade as zero remaining payments.
export function completeMonthlyInstallments(
  planMonths: number,
  rows: Array<{ id: string; installment_no: number; status: string; due_amount: number; paid_amount: number }> | null,
): boolean {
  if (![3, 6, 9, 12].includes(planMonths) || !Array.isArray(rows) || rows.length !== planMonths) return false;
  const ids = new Set(rows.map((row) => row.id));
  const sequence = new Set(rows.map((row) => row.installment_no));
  return (
    ids.size === planMonths &&
    sequence.size === planMonths &&
    rows.every(
      (row) =>
        typeof row.id === "string" &&
        row.id &&
        Number.isInteger(row.installment_no) &&
        row.installment_no >= 1 &&
        row.installment_no <= planMonths &&
        ["scheduled", "part_paid", "paid", "cancelled"].includes(row.status) &&
        Number.isFinite(Number(row.due_amount)) &&
        Number(row.due_amount) > 0 &&
        Number.isFinite(Number(row.paid_amount)) &&
        Number(row.paid_amount) >= 0 &&
        Number(row.paid_amount) <= Number(row.due_amount),
    )
  );
}
