import { readCompleteRows } from "@/webnext/shared/lib/scopedEngagementRead";

const pageSize = 250;

export async function readFinanceReportPages<T>(
  read: (from: number, to: number) => PromiseLike<{ data: unknown; count: number | null; error: unknown }>,
  identify: (row: T) => string,
  inScope: (row: T) => boolean,
  signal: AbortSignal,
): Promise<T[]> {
  const rows = await readCompleteRows(async (from, limit) => {
    signal.throwIfAborted();
    const page = await read(from, from + limit - 1);
    signal.throwIfAborted();
    if (page.error || !Array.isArray(page.data)) throw new Error("The complete Finance report could not be loaded. Please retry.");
    return { rows: (page.data as T[]).map(row => ({ id: identify(row), row })), total: page.count };
  }, ({ row }) => inScope(row), pageSize);
  return rows.map(({ row }) => row);
}
