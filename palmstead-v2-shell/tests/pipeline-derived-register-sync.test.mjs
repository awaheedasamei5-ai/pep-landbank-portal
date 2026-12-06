import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { MutationObserver, QueryClient, QueryObserver } from '@tanstack/react-query';

// Exercise the actual mutation hooks under Node. Only React bindings,
// planning and backend calls are fixtures; the query cache is real.
const bindings = Symbol.for('palmstead.pipeline-derived-register-sync');
const binding = `globalThis[Symbol.for(${JSON.stringify(Symbol.keyFor(bindings))})]`;
const code = (source) => ({ url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true });
const hook = registerHooks({
  resolve(specifier, context, next) {
    const mutationHook = /\/(usePipelineImport|useCompanyLeads)\.ts$/.test(context.parentURL ?? '');
    if (mutationHook) {
      if (specifier === '@tanstack/react-query') return code(`
        export const useMutation = (options) => ${binding}.mutation(options);
        export const useQueryClient = () => ${binding}.cache;
        export const useQuery = () => { throw new Error('Unexpected React query in test'); };
      `);
      if (specifier === '../../../data/source') return code(`export const getDataSource = () => ${binding}.dataSource;`);
      if (specifier === '../../../auth/useSessionStore') return code(`export const useSessionStore = (select) => select(${binding}.session);`);
      if (specifier === './useConfigSettings') return code('export const useConfig = () => ({ data: {} });');
      if (specifier === '../lib/pipelineImportLogic') return code(`export const planImportRows = () => ${binding}.plan;`);
    }
    try {
      return next(specifier, context);
    } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) {
        return next(specifier + '.ts', context);
      }
      throw error;
    }
  },
});
const { useCommitPipelineImport } = await import('../src/webnext/features/manager/hooks/usePipelineImport.ts');
const { useAssignCompanyLeadHandler, useSetLeadSource } = await import('../src/webnext/features/company-leads/hooks/useCompanyLeads.ts');

const key = {
  master: ['leadsAll', 'fixture-manager', 'manager', 'projected-pipeline-register', 'master'],
  company: ['companyLeads', 'fixture-manager', 'manager', 'projected-pipeline-register', 'company'],
  staff: ['leads', 'fixture-agent', 'agent', 'projected-pipeline-register', 'staff'],
  reports: ['reportsLeads', 'fixture-manager', 'manager', false],
  detail: ['lead', 'fixture-manager', 'manager', 'company', 'fictional'],
};
const fictional = { id: 'fictional', name: 'Fictional company lead', agent: 'company', contact: '', assignedAgent: null, leadSource: 'Referral' };

function deferred() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

function fixture(t) {
  const cache = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } });
  const readGate = deferred();
  const reads = [];
  const writes = [];
  const stops = [];
  let row = { ...fictional };
  const project = (scope) => scope === 'staff' ? [] : scope === 'detail' ? row : [row];
  for (const [scope, queryKey] of Object.entries(key)) {
    cache.setQueryData(queryKey, project(scope));
    const observer = new QueryObserver(cache, {
      queryKey,
      queryFn: async () => {
        reads.push(scope);
        await readGate.promise;
        return project(scope);
      },
    });
    stops.push(observer.subscribe(() => {}));
  }
  const dataSource = {
    leads: {
      listForAgent: async (owner) => owner === row.agent ? [row] : [],
      listAll: async () => [row],
      reassignAndUpdate: async (id, owner, patch) => {
        assert.equal(id, fictional.id);
        writes.push('workbook');
        row = { ...row, ...patch, agent: owner ?? row.agent };
      },
      assignHandler: async (id, agentKey) => {
        assert.equal(id, fictional.id);
        writes.push('handler');
        row = { ...row, assignedAgent: agentKey };
      },
      setSource: async (id, source) => {
        assert.equal(id, fictional.id);
        writes.push('source');
        row = { ...row, leadSource: source };
      },
    },
    staff: { listAll: async () => [{ key: 'fixture-agent' }] },
    importBatches: { create: async (_key, _name, batch) => {
      assert.equal(batch.updatedCount, 1);
      writes.push('import audit');
    } },
  };
  globalThis[bindings] = {
    cache, mutation: (options) => new MutationObserver(cache, options),
    session: { demoMode: false, profile: { key: 'fixture-manager', name: 'Fictional manager' } },
    dataSource,
    plan: [{
      kind: 'update', existing: fictional, row: { name: 'Corrected fictional lead' },
      reassignToAgentKey: null, patch: { name: 'Corrected fictional lead' },
    }],
  };
  t.after(() => {
    readGate.resolve();
    stops.forEach((stop) => stop());
    cache.clear();
    delete globalThis[bindings];
  });
  return { cache, dataSource, reads, readGate, writes };
}

async function verifyRefetch(f, expectedScopes, field, updatedValue, t) {
  assert.deepEqual(f.reads.sort(), [...expectedScopes].sort());
  assert.equal(f.cache.getQueryState(key.master).fetchStatus, 'fetching');
  assert.equal(f.cache.getQueryState(key.detail).isInvalidated, false);
  f.readGate.resolve();
  await t.waitFor(() => {
    assert.equal(f.cache.getQueryData(key.master)[0][field], updatedValue);
    assert.equal(f.cache.getQueryData(key.company)[0][field], updatedValue);
  });
  for (const scope of ['master', 'company']) {
    assert.equal(f.cache.getQueryData(key[scope])[0].agent, 'company');
  }
  assert.deepEqual(f.cache.getQueryData(key.staff), []);
}

test('successful canonical import refreshes scoped registers and reports without delaying completion', { timeout: 2_000 }, async (t) => {
  const f = fixture(t);
  const result = await useCommitPipelineImport({ companyOnly: true }).mutate({
    rows: [{ leadId: fictional.id }], exportedAt: null, archiveMissing: false,
  });
  assert.equal(result.updated, 1);
  assert.deepEqual(f.writes, ['workbook', 'import audit']);
  await verifyRefetch(f, ['master', 'company', 'staff', 'reports'], 'name', 'Corrected fictional lead', t);
});

for (const [name, hook, input, field, value] of [
  ['handler', useAssignCompanyLeadHandler, { agentKey: 'fixture-agent' }, 'assignedAgent', 'fixture-agent'],
  ['source', useSetLeadSource, { source: 'Walk-in' }, 'leadSource', 'Walk-in'],
]) {
  test(`successful company ${name} refreshes Master and Company without moving the lead or waiting for refetch`, { timeout: 2_000 }, async (t) => {
    const f = fixture(t);
    await hook().mutate({ id: fictional.id, ...input });
    assert.deepEqual(f.writes, [name]);
    await verifyRefetch(f, ['master', 'company', 'staff'], field, value, t);
    assert.equal(f.cache.getQueryState(key.reports).isInvalidated, false);
  });
}

test('a failed handler write does not refresh or fabricate a change', async (t) => {
  const f = fixture(t);
  f.dataSource.leads.assignHandler = async () => { throw Error('Fixture write rejected'); };
  await assert.rejects(() => useAssignCompanyLeadHandler().mutate({ id: fictional.id, agentKey: 'fixture-agent' }), /rejected/);
  assert.deepEqual(f.reads, []);
  assert.deepEqual(f.cache.getQueryData(key.master), [fictional]);
});

process.on('exit', () => hook.deregister());
