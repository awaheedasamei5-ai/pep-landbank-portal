import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { invalidateLeadRegisters } from '../src/webnext/features/pipeline/lib/invalidateLeadRegisters.ts';

const key = {
  master: ['leadsAll', 'fixture-manager', 'manager', 'projected-pipeline-register', 'master'],
  staff: ['leads', 'fixture-agent', 'agent', 'projected-pipeline-register', 'staff'],
  company: ['companyLeads', 'fixture-manager', 'manager', 'projected-pipeline-register', 'company'],
  unrelated: ['leadsArchived', 'fixture-manager', 'manager', false],
};

function warm() {
  return new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
}

test('all active registers re-read their own server projections after a lead change', async () => {
  const qc = warm();
  const own = { id: 'a', name: 'Fictional owner lead' };
  const company = { id: 'c', name: 'Fictional company lead' };
  const renamed = { ...own, name: 'Fictional corrected owner lead' };
  let server = { master: [own, company], staff: [own], company: [company], unrelated: [] };
  const reads = [];
  const stop = Object.keys(key).map((scope) => {
    qc.setQueryData(key[scope], server[scope]);
    const observer = new QueryObserver(qc, {
      queryKey: key[scope], queryFn: async () => {
        reads.push(scope);
        return server[scope];
      },
    });
    return observer.subscribe(() => {});
  });
  try {
    assert.deepEqual(reads, [], 'warm mounted registers do not refetch by themselves');
    server = { master: [renamed, company], staff: [renamed], company: [company], unrelated: [] };
    await invalidateLeadRegisters(qc);
    assert.deepEqual(reads.sort(), ['company', 'master', 'staff']);
    assert.deepEqual(qc.getQueryData(key.master), [renamed, company]);
    assert.deepEqual(qc.getQueryData(key.staff), [renamed]);
    assert.deepEqual(qc.getQueryData(key.company), [company]);
    assert.equal(qc.getQueryState(key.unrelated).isInvalidated, false);
  } finally {
    stop.forEach((unsubscribe) => unsubscribe());
    qc.clear();
  }
});

test('warm unmounted registers are stale without eager cross-workspace reads', async () => {
  const qc = warm();
  try {
    for (const queryKey of Object.values(key)) await qc.fetchQuery({
      queryKey, queryFn: async () => [],
    });
    await invalidateLeadRegisters(qc);
    for (const scope of ['master', 'staff', 'company']) {
      assert.equal(qc.getQueryState(key[scope]).isInvalidated, true);
      assert.equal(qc.getQueryState(key[scope]).fetchStatus, 'idle');
    }
    assert.equal(qc.getQueryState(key.unrelated).isInvalidated, false);
  } finally {
    qc.clear();
  }
});
