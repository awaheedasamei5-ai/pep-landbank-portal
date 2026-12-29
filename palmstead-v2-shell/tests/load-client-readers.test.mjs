import assert from 'node:assert/strict';
import test from 'node:test';
import { benchmark, parseArgs } from '../scripts/load-client-readers.mjs';

test('only fixed loopback virtual-user stages accepted, no remote targets', () => {
  assert.equal(parseArgs([]), 1);
  assert.equal(parseArgs(["--paced"]),100);
  for (const users of [1,10,50,100]) assert.equal(parseArgs(['--users='+users]),users);
  for (const args of [['--users=1000'],['--url=https://example.test'],['--users=100','--url=http://127.0.0.1'],['--users=0']]) {
    assert.throws(()=>parseArgs(args),/Only --users/);
  }
});
test('actual SDK and complete readers reject incomplete history and validate a large capped fixture',async()=>{
  const good=await benchmark(10,{journeyLimit:10});
  assert.equal(good.complete,10);assert.equal(good.failed,0);assert.equal(good.contractViolations,0);
  assert.equal(good.requests,34);assert.equal(good.activity,17);assert.equal(good.payments,17);
  for(const fault of ["incomplete","foreign"]){
    const failed=await benchmark(1,{journeyLimit:1,fault});
    assert.equal(failed.complete,0);assert.equal(failed.failed,1);assert.equal(failed.faultResponses,1);
    assert.equal(failed.contractViolations,0);
  }
});

test('paced stage accounts for every offered journey, never exceeds cap',async()=>{
  const r=await benchmark(100,{journeyLimit:10,paced:true});
  assert.equal(r.complete+r.failed+r.generatorLate+r.capacityDrops,r.journeys);
  assert.equal(r.started,r.complete+r.failed);
  assert.ok(r.peakActiveJourneys<=100);
  assert.equal(r.contractViolations,0);
});
