import assert from 'node:assert/strict';
import test from 'node:test';
import {pipelineVisitRange,pipelineVisitReturnHref,pipelineVisitsHref} from '../src/webnext/shared/lib/pipelineVisitsLink.ts';

const range={from:'2026-12-01',to:'2026-12-14'};
const origin='https://fixture.invalid';
test('the Staff handoff and return keep the exact Pipeline dates',()=>{
  const visit=new URL(pipelineVisitsHref(range),origin);
  assert.deepEqual(pipelineVisitRange(visit.searchParams),range);
  const back=new URL(pipelineVisitReturnHref(range),origin);
  assert.equal(back.pathname,'/dashboard/pipeline');
  assert.deepEqual(Object.fromEntries(back.searchParams),{view:'dashboard',report:'2026-12-01..2026-12-14'});
});
test('Management scope and report cohort survive the round trip',()=>{
  const visit=new URL(pipelineVisitsHref(range,'fictional-agent',true),origin);
  const back=new URL(pipelineVisitReturnHref(range,visit.searchParams.get('agent'),visit.searchParams.get('balanceScope')==='added'),origin);
  assert.equal(back.searchParams.get('agent'),'fictional-agent');
  assert.equal(back.searchParams.get('balanceScope'),'added');
});
test('staff scope is a query parameter, never a return destination',()=>{
  const candidate='//external.invalid?view=register';
  const back=new URL(pipelineVisitReturnHref(range,candidate),origin);
  assert.equal(back.origin,origin);
  assert.equal(back.pathname,'/dashboard/pipeline');
  assert.equal(back.searchParams.get('agent'),candidate);
  assert.equal(back.searchParams.get('view'),'dashboard');
});
