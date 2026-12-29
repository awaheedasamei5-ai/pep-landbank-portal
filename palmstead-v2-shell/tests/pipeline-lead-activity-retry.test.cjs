const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

function fixture(profile, demoMode = false) {
  const calls = [];
  const exports = {};
  const compiled = ts.transpileModule(fs.readFileSync('src/webnext/features/pipeline/hooks/useLead.ts', 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  vm.runInNewContext(compiled, {
    exports,
    require(name) {
      if (name === '@tanstack/react-query') return { useQuery: options => options };
      if (name.endsWith('/useSessionStore')) return { useSessionStore: select => select({ profile, demoMode }) };
      if (name.endsWith('/pipelineLeadIntent')) return { createPipelineLeadIntent: () => ({}) };
      if (name.endsWith('/data/source')) return { getDataSource: demo => ({ activityLog: {
        listForLead: async (id, signal) => { calls.push({ id, demo, signal }); return [{ id: 'fictional-activity' }]; },
      } }) };
      return {};
    },
  });
  return { hooks: exports, calls };
}

test('only exact Pipeline activity query disables whole-query retries, preserving scope and explicit read', async () => {
  for (const profile of [{ key: 'fictional-agent', role: 'agent' }, { key: 'fictional-manager', role: 'manager' }]) {
    const f = fixture(profile);
    const query = f.hooks.useActivityForLead('fictional-lead');
    assert.equal(query.retry, false);
    assert.equal(query.enabled, true);
    assert.deepEqual(Array.from(query.queryKey), ['activityForLead', 'fictional-lead', profile.key, profile.role, false]);
    assert.deepEqual(f.calls, []);
    const signal = new AbortController().signal;
    await query.queryFn({ signal }); await query.queryFn({ signal });
    assert.deepEqual(f.calls, [{ id: 'fictional-lead', demo: false, signal }, { id: 'fictional-lead', demo: false, signal }]);
    assert.equal(f.hooks.useSiteVisitsForLead('fictional-lead').retry, undefined);
    assert.equal(f.hooks.useComplaintsForLead('fictional-lead').retry, undefined);
  }
});

test('missing viewer or lead does not enable the query; demo mode stays in separate key', () => {
  assert.equal(fixture(null).hooks.useActivityForLead('fictional-lead').enabled, false);
  const f = fixture({ key: 'fictional-agent', role: 'agent' }, true);
  assert.equal(f.hooks.useActivityForLead('').enabled, false);
  assert.deepEqual(Array.from(f.hooks.useActivityForLead('fictional-lead').queryKey),
    ['activityForLead', 'fictional-lead', 'fictional-agent', 'agent', true]);
});
