import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { canExportPerformanceSnapshot, isPerformancePeriodValid, performanceReadiness, readCompleteReportRows } from './performanceReadiness.ts';

test('separates initial loading, retrying, refreshing, hard error, and cached degradation', () => {
  assert.equal(performanceReadiness({ status: 'pending', fetchStatus: 'fetching', hasSnapshot: false }), 'loading');
  assert.equal(performanceReadiness({ status: 'error', fetchStatus: 'fetching', hasSnapshot: false }), 'loading');
  assert.equal(performanceReadiness({ status: 'success', fetchStatus: 'fetching', hasSnapshot: true }), 'refreshing');
  assert.equal(performanceReadiness({ status: 'error', fetchStatus: 'idle', hasSnapshot: false }), 'unavailable');
  assert.equal(performanceReadiness({ status: 'error', fetchStatus: 'idle', hasSnapshot: true }), 'degraded');
  assert.equal(performanceReadiness({ status: 'pending', fetchStatus: 'paused', hasSnapshot: false }), 'unavailable');
  assert.equal(performanceReadiness({ status: 'success', fetchStatus: 'paused', hasSnapshot: true }), 'degraded');
  assert.equal(performanceReadiness({ status: 'success', fetchStatus: 'idle', hasSnapshot: true }), 'ready');
});

test('a failed refresh keeps TanStack’s last snapshot but blocks export; successful retry restores it', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const queryKey = ['performance', 'fixture-agent'];
  const snapshot = await client.fetchQuery({ queryKey, queryFn: () => Promise.resolve({ visits: [1] }) });
  assert.equal(canExportPerformanceSnapshot(snapshot, client.getQueryState(queryKey)), true);
  await assert.rejects(client.fetchQuery({ queryKey, queryFn: () => Promise.reject(new Error('Costs unavailable')) }), /Costs/);
  const failed = client.getQueryState(queryKey);
  assert.equal(failed?.data, snapshot);
  assert.equal(canExportPerformanceSnapshot(snapshot, failed), false);
  await client.fetchQuery({ queryKey, queryFn: () => Promise.resolve({ visits: [2] }) });
  const retried = client.getQueryData(queryKey); // The observer sees this structurally shared cache value.
  assert.equal(canExportPerformanceSnapshot(snapshot, client.getQueryState(queryKey)), false);
  assert.equal(canExportPerformanceSnapshot(retried, client.getQueryState(queryKey)), true);
  await client.invalidateQueries({ queryKey, refetchType: 'none' });
  assert.equal(canExportPerformanceSnapshot(retried, client.getQueryState(queryKey)), false);
  client.clear();
});

test('confirmed empty is exportable; missing or actively refreshing data is not', () => {
  const empty = { visits: [], leads: [], staff: [], allocations: [] };
  const success = { status: 'success', fetchStatus: 'idle', isInvalidated: false, data: empty } as const;
  assert.equal(canExportPerformanceSnapshot(empty, success), true);
  assert.equal(canExportPerformanceSnapshot(undefined, success), false);
  assert.equal(canExportPerformanceSnapshot(empty, { ...success, fetchStatus: 'fetching' }), false);
  assert.equal(canExportPerformanceSnapshot(empty, { ...success, fetchStatus: 'paused' }), false);
});

test('custom dates must be complete, actual calendar dates, and chronologically valid', () => {
  assert.equal(isPerformancePeriodValid(null), true);
  assert.equal(isPerformancePeriodValid({ from: '2024-02-29', to: '2024-02-29' }), true);
  assert.equal(isPerformancePeriodValid({ from: '', to: '2026-03-01' }), false);
  assert.equal(isPerformancePeriodValid({ from: '2026-02-30', to: '2026-03-01' }), false);
  assert.equal(isPerformancePeriodValid({ from: '2026-03-02', to: '2026-03-01' }), false);
});

const id = (row: { id: string }) => row.id;
test('walks all pages despite a server-side cap below page size, and accepts only verified empty', async () => {
  const source = Array.from({ length: 1033 }, (_, i) => ({ id: String(i) }));
  const offsets: number[] = [];
  const rows = await readCompleteReportRows(async (from, to) => {
    offsets.push(from);
    return { data: source.slice(from, Math.min(from + 250, to + 1)), count: source.length, error: null };
  }, id);
  assert.deepEqual(offsets, [0, 250, 500, 750, 1000]);
  assert.deepEqual(rows, source);
  assert.deepEqual(await readCompleteReportRows(async () => ({ data: [], count: 0, error: null }), id), []);
});

test('fails closed on missing counts, interrupted pages, duplicate rows, API errors, and changing totals', async () => {
  await assert.rejects(readCompleteReportRows(async () => ({ data: [], count: null, error: null }), id));
  await assert.rejects(readCompleteReportRows(async () => ({ data: [], count: 1, error: null }), id));
  await assert.rejects(readCompleteReportRows(async () => ({ data: [{ id: 'a' }], count: 2, error: null }), id));
  await assert.rejects(readCompleteReportRows(async (from) => from > 0
    ? { data: null, count: null, error: new Error('page failed') }
    : { data: [{ id: 'a' }], count: 2, error: null }, id), /page failed/);
  await assert.rejects(readCompleteReportRows(async (from) => ({ data: [{ id: String(from) }], count: from ? 3 : 2, error: null }), id));
});
