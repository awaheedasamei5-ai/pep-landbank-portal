import assert from 'node:assert/strict';
import test from 'node:test';
import { homeUpcomingVisitCountKey, readHomeUpcomingVisitCount } from '../src/app/(main)/dashboard/default/_components/home-visit-count.ts';

const range={agentKey:'fictional-staff',allVisible:false,start:'2026-12-29',until:'2027-01-04'};
const signal=new AbortController().signal;
function fake(response) {
  const operations=[];
  const client = { from(...args){operations.push(['from',...args]);return chain;} };
  const chain = Object.fromEntries(['select','is','gte','lte','or','eq','abortSignal'].map(fn=>[fn,(...args)=>{
    operations.push([fn,...args]);return fn==='abortSignal'?Promise.resolve(response):chain;
  }]));
  return {client,operations};
}
test('staff reads an exact count only, preserving own scope, Ghana dates and active status',async()=>{
  const {client,operations}=fake({count:51,error:null});
  assert.equal(await readHomeUpcomingVisitCount(client,range,signal),51);
  assert.deepEqual(operations,[
    ['from','site_visits'],['select','id',{head:true,count:'exact'}],['is','deleted_at',null],
    ['gte','visit_date','2026-12-29'],['lte','visit_date','2027-01-04'],
    ['or','status.is.null,status.not.ilike.cancelled'],['eq','agent_key','fictional-staff'],['abortSignal',signal],
  ]);
});
test('management uses only the existing authorized scope without substituting a recorder filter',async()=>{
  const {client,operations}=fake({count:1012,error:null});
  assert.equal(await readHomeUpcomingVisitCount(client,{...range,allVisible:true},signal),1012);
  assert.ok(!operations.some(x=>x[0]==='eq'));
});
test('verified zero is not a failed, absent, fractional or negative count',async()=>{
  assert.equal(await readHomeUpcomingVisitCount(fake({count:0,error:null}).client,range,signal),0);
  for(const result of [{count:null,error:null},{count:0,error:Error('read failed')},{count:-1,error:null},{count:1.25,error:null}]) {
    await assert.rejects(readHomeUpcomingVisitCount(fake(result).client,range,signal),/could not be verified/);
  }
  const blank=fake({count:0,error:null});
  await assert.rejects(readHomeUpcomingVisitCount(blank.client,{...range,agentKey:''},signal),/scope/);
  assert.deepEqual(blank.operations,[]);
});
test('booking events invalidate the count prefix, but scope and date prevent cache mixing',()=>{
  const key=homeUpcomingVisitCountKey(range,false);
  assert.equal(key[0],'weekSiteVisits');
  for(const x of [homeUpcomingVisitCountKey({...range,allVisible:true},false),homeUpcomingVisitCountKey({...range,agentKey:'another'},false),
    homeUpcomingVisitCountKey({...range,start:'2026-12-30'},false),homeUpcomingVisitCountKey(range,true)]) assert.notDeepEqual(x,key);
});
