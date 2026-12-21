import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/lib/palmstead/home-drilldown') return next('../../../../lib/palmstead/home-drilldown.ts', context);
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
const { getInsightLists } = await import('../src/webnext/features/smart-insights/lib/smartInsightsLogic.ts');
const { filterPipelineSignalLeads, computePipelineKpis, filterLeads, EMPTY_FILTERS } =
  await import('../src/webnext/features/pipeline/lib/pipelineListLogic.ts');
hook.deregister();

test('both registers suppress allocation nudges and eligibility for paid catalog sizes only', () => {
  for (const agent of ['test-agent', 'company']) {
    const lead = (id, plotType, amtPaid) => ({ id, agent, plotType, amtPaid, grandTotal: 100, stage: '2B', date: '2026-12-01', priority: 'High' });
    const fixtures = [
      lead('catalog70Near', '70 × 70 ft', 25), lead('catalog100Near', '100 × 100 ft', 25),
      lead('catalog70Ready', '70 × 70 ft', 50), lead('catalog100Ready', '100 × 100 ft', 99),
      lead('catalogPaid', '100 × 100 ft', 100),
      lead('full', 'Full Plot', 50), lead('half', 'Half Plot', 30),
      lead('halfNear', 'Half Plot', 25),
    ];
    const ids = (rows) => rows.map((row) => row.id);
    assert.deepEqual(ids(getInsightLists(fixtures).nearTrigger), ['halfNear']);
    assert.deepEqual(ids(filterPipelineSignalLeads(fixtures, 'allocation-ready')), ['full', 'half']);
    assert.deepEqual(ids(filterLeads(fixtures, { ...EMPTY_FILTERS, allocationReady: 'ready' })), ['full', 'half']);
    assert.deepEqual(ids(filterPipelineSignalLeads(fixtures, 'high-priority')), ids(fixtures));
    const kpis = computePipelineKpis(fixtures, 0);
    assert.equal(kpis.allocationReady, 2);
    assert.equal(kpis.fullyPaid, 1);
  }
});
