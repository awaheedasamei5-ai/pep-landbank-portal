export type PerformanceQueryStatus = {
  status: 'pending' | 'success' | 'error';
  fetchStatus: 'idle' | 'fetching' | 'paused';
  hasSnapshot: boolean;
};

export function performanceReadiness({ status, fetchStatus, hasSnapshot }: PerformanceQueryStatus) {
  if (fetchStatus === 'fetching') return hasSnapshot ? 'refreshing' : 'loading';
  if (status === 'error' || fetchStatus === 'paused') return hasSnapshot ? 'degraded' : 'unavailable';
  return status === 'success' && hasSnapshot ? 'ready' : 'loading';
}

export function canExportPerformanceSnapshot(
  snapshot: unknown,
  live: (Omit<PerformanceQueryStatus, 'hasSnapshot'> & { data: unknown; isInvalidated: boolean }) | undefined,
) {
  return snapshot !== undefined && live?.data === snapshot && live.status === 'success'
    && live.fetchStatus === 'idle' && !live.isInvalidated;
}

export function isPerformancePeriodValid(range: { from: string; to: string } | null) {
  function isReportDate(value: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  return !range || (isReportDate(range.from) && isReportDate(range.to) && range.from <= range.to);
}

type ReportPage<T> = { data: T[] | null; count: number | null; error: unknown };

// The server may cap each response below the requested page size. Advance
// by actual rows received and do not publish a snapshot until every visible
// row was accounted for. Stable ordering and IDs catch overlapping pages.
export async function readCompleteReportRows<T>(
  readPage: (from: number, to: number) => PromiseLike<ReportPage<T>>,
  rowId: (row: T) => string,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expectedCount: number | null = null;
  while (expectedCount === null || rows.length < expectedCount) {
    const offset = rows.length;
    const { data, count, error } = await readPage(offset, offset + 499);
    if (error) throw error;
    if (!data || count === null || !Number.isSafeInteger(count) || count < 0
      || (expectedCount !== null && count !== expectedCount)
      || offset + data.length > count || (!data.length && offset < count)) {
      throw new Error('A report data source did not return a complete result.');
    }
    expectedCount = count;
    for (const row of data) {
      const id = rowId(row);
      if (typeof id !== 'string' || !id || seen.has(id)) throw new Error('Report data changed during loading.');
      seen.add(id);
      rows.push(row);
    }
  }
  return rows;
}
