import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, runFixture, summarize, workloads } from '../scripts/load-fixture.mjs';

test('load fixture rejects target flags, malformed and unbounded inputs', () => {
  for (const args of [['--target=https://palmstead-v2-shell.vercel.app'], ['--users=101'], ['--iterations=21'], ['--users=0'], ['--users=2.5'], ['--users=1','--users=2'], ['https://example.test']]) {
    assert.throws(() => parseArgs(args));
  }
  assert.deepEqual(parseArgs(['--users=100', '--iterations=1']), {users: 100,iterations: 1});
});
test('actual loopback fixture checks exact synthetic results', async () => {
  const report = await runFixture({users: 10, iterations: 2});
  assert.equal(report.mode,'synthetic-loopback-only');
  assert.equal(report.requests,10 * 2 * workloads.length);
  assert.equal(report.errors,0);
  assert.ok(report.p95Ms >= report.p50Ms);
  for(const kind of workloads) assert.equal(report.byWorkload[kind].requests,20);
});
test('scope mismatch and unavailable fixture are counted without retries',async()=>{
  for(const fault of ['scope','unavailable']){
    const report=await runFixture({users:2,iterations:1,fault});
    assert.equal(report.requests,12);
    assert.equal(report.errors,2);
  }
});
test('percentiles include failures to avoid optimistic reporting',()=>{
  const report=summarize([{kind:'home-summary',ms:1,ok:true},{kind:'home-summary',ms:100,ok:false}],101);
  assert.equal(report.errors,1);
  assert.equal(report.p95Ms,100);
  assert.equal(report.byWorkload['pipeline-page'].p95Ms,null);
});
