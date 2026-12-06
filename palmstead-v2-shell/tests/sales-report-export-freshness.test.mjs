import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { saveFreshSalesReport } from '../src/webnext/shared/lib/saveFreshSalesReport.ts';

const key = ['salesReportData', 'company', 'fixture-manager', 'manager'];
const gate = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

function fixture(t) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  t.after(() => qc.clear());
  const original = { approved: 300 };
  const saved = [];
  qc.setQueryData(key, original);
  const exportPdf = (displayed = original, build = async () => ({ approved: displayed.approved })) =>
    saveFreshSalesReport({ displayed, read: () => qc.getQueryState(key), build, save: (pdf) => saved.push(pdf) });
  return { qc, original, saved, exportPdf };
}

test('a settled snapshot still downloads the selected report', async (t) => {
  const f = fixture(t);
  await f.exportPdf();
  assert.deepEqual(f.saved, [{ approved: 300 }]);
});

test('a known-invalidated cache cannot export totals even before a refresh starts', async (t) => {
  const f = fixture(t);
  await f.qc.invalidateQueries({ queryKey: key, refetchType: 'none' });
  await assert.rejects(f.exportPdf(), /updating or unavailable/);
  assert.deepEqual(f.saved, []);
});

test('an in-flight refetch prevents exporting the previous cached totals', async (t) => {
  const f = fixture(t);
  const read = gate();
  const fetch = f.qc.fetchQuery({ queryKey: key, staleTime: 0, queryFn: () => read.promise });
  assert.equal(f.qc.getQueryState(key).fetchStatus, 'fetching');
  await assert.rejects(f.exportPdf(), /updating or unavailable/);
  read.resolve({ approved: 700 });
  await fetch;
  await f.exportPdf(f.qc.getQueryData(key));
  assert.deepEqual(f.saved, [{ approved: 700 }]);
});

test('a payment update during PDF assembly stops the old file before the save call', async (t) => {
  const f = fixture(t);
  const drawing = gate();
  const download = f.exportPdf(f.original, () => drawing.promise);
  f.qc.setQueryData(key, { approved: 700 });
  drawing.resolve({ approved: 300 });
  await assert.rejects(download, /changed while the PDF was preparing/);
  assert.deepEqual(f.saved, []);
});

test('even an equal-valued replacement revision cannot slip through during PDF assembly', async (t) => {
  const f = fixture(t);
  const drawing = gate();
  const download = f.exportPdf(f.original, () => drawing.promise);
  f.qc.setQueryData(key, { approved: 300 });
  assert.equal(f.qc.getQueryData(key), f.original, 'query structurally shared equal data');
  drawing.resolve({ approved: 300 });
  await assert.rejects(download, /changed while the PDF was preparing/);
  assert.deepEqual(f.saved, []);
});

test('a mixed render and cache revision cannot export stale totals', async (t) => {
  const f = fixture(t);
  f.qc.setQueryData(key, { approved: 700 });
  await assert.rejects(f.exportPdf(), /updating or unavailable/);
  assert.deepEqual(f.saved, []);
});

test('a failed refresh with a previous cached report does not allow export', async (t) => {
  const f = fixture(t);
  await assert.rejects(f.qc.fetchQuery({ queryKey: key, staleTime: 0, queryFn: () => Promise.reject(Error('fictional offline failure')) }));
  assert.equal(f.qc.getQueryData(key), f.original);
  await assert.rejects(f.exportPdf(), /updating or unavailable/);
  assert.deepEqual(f.saved, []);
});
