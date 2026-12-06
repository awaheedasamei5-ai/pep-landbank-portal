import assert from 'node:assert/strict';
import test from 'node:test';
import { createPipelineLeadIntent } from '../src/webnext/features/pipeline/lib/pipelineLeadIntent.ts';

test('register-click handoff is exact, single-use and never shared across viewer changes or caches', async () => {
  const handoff = createPipelineLeadIntent();
  const cache = {};
  const staff = { key: 'staff-A' };
  const refreshedProfile = { key: 'staff-A' };
  let reads = 0;
  const read = async () => { reads += 1; return 'fresh exact record'; };
  const scope = JSON.stringify(['lead', 'staff-A', 'agent', 'pipeline', 'lead-A']);
  handoff.begin(cache, staff, scope, read, 100);
  handoff.begin(cache, staff, scope, read, 101);
  assert.equal(reads, 1);
  assert.equal(handoff.take(cache, refreshedProfile, scope, 102), undefined);
  assert.equal(handoff.take({}, staff, scope, 103), undefined);
  assert.equal(handoff.take(cache, staff, scope.replace('pipeline', 'company'), 104), undefined);
  assert.equal(handoff.take(cache, staff, scope.replace('lead-A', 'lead-B'), 105), undefined);
  assert.equal(await handoff.take(cache, staff, scope, 106), 'fresh exact record');
  assert.equal(handoff.take(cache, staff, scope, 107), undefined);
});

test('expired and superseded route intents do not hydrate another detail', async () => {
  const handoff = createPipelineLeadIntent();
  const cache = {};
  const staff = {};
  handoff.begin(cache, staff, 'expired', async () => 'old', 0);
  assert.equal(handoff.take(cache, staff, 'expired', 3000), undefined);
  handoff.begin(cache, staff, 'older', async () => 'older', 4000);
  handoff.begin(cache, staff, 'newer', async () => 'newer', 4001);
  assert.equal(handoff.take(cache, staff, 'older', 4002), undefined);
  assert.equal(await handoff.take(cache, staff, 'newer', 4003), 'newer');
});

test('verified not-found and failures still belong to the exact navigation', async () => {
  const handoff = createPipelineLeadIntent();
  const cache = {};
  const staff = {};
  handoff.begin(cache, staff, 'not-found', async () => null, 0);
  assert.equal(await handoff.take(cache, staff, 'not-found', 1), null);
  handoff.begin(cache, staff, 'failed-read', async () => { throw Error('fixture read failed'); }, 2);
  await assert.rejects(handoff.take(cache, staff, 'failed-read', 3), /fixture read failed/);
});
