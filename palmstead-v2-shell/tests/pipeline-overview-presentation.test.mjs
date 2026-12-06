import assert from 'node:assert/strict';
import test from 'node:test';
import { collectionCoverage, formatPipelineAmount } from '../src/webnext/features/pipeline/lib/pipelineOverviewPresentation.ts';

test('amounts show pesewas instead of rounding a shortfall to zero', () => {
  assert.equal(formatPipelineAmount(0.01), '0.01');
  assert.equal(formatPipelineAmount(623000012.5), '623,000,012.50');
  assert.equal(formatPipelineAmount(NaN), '—');
});

test('collection coverage represents the actual amount, not a fabricated trend', () => {
  assert.deepEqual(collectionCoverage(0, 1000), { label: '0%', fraction: 0 });
  assert.deepEqual(collectionCoverage(9, 30), { label: '30%', fraction: 0.3 });
  assert.deepEqual(collectionCoverage(1001, 1000), { label: '100.1%', fraction: 1 });
});

test('a genuine shortfall is never labelled or rendered as fully collected', () => {
  assert.deepEqual(collectionCoverage(999.99, 1000), { label: '<100%', fraction: 999.99 / 1000 });
  assert.deepEqual(collectionCoverage(0.01, 1000), { label: '<0.1%', fraction: 0.01 / 1000 });
});

test('missing or invalid comparison figures do not produce a loading/empty percentage', () => {
  for (const [collected, pipelineValue] of [[0, 0], [100, -1], [-1, 100], [NaN, 100]]) {
    assert.equal(collectionCoverage(collected, pipelineValue), null);
  }
});
