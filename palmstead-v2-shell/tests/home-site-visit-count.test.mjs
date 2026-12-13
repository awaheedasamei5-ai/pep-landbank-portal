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
    ['from','site_visits'],['select','id',{head:true,count:'exact'}],['is','deleted_at',null],['is','attended',null],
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

test('same-window Upcoming parity: excludes attended, no-show and out-of-scope bookings', async () => {
  const own='fictional-staff', another='fictional-colleague';
  const base={agent_key:own,visit_date:'2026-12-29',status:'Pending',deleted_at:null,attended:null};
  const rows=[
    base,{...base,visit_date:'2027-01-04',status:null},{...base,attended:true},{...base,attended:false},
    {...base,visit_date:'2026-12-28'},{...base,visit_date:'2027-01-05'},
    {...base,deleted_at:'2026-12-29',status:'Cancelled'},{...base,agent_key:another},
  ];
  const run=(scope)=>{
    const predicates=[];
    const query={
      select(field,options){assert.equal(field,'id');assert.deepEqual(options,{head:true,count:'exact'});return this;},
      is(col,val){predicates.push(row=>row[col]===val);return this;},
      gte(col,val){predicates.push(row=>row[col]>=val);return this;},
      lte(col,val){predicates.push(row=>row[col]<=val);return this;},
      or(expression){assert.equal(expression,'status.is.null,status.not.ilike.cancelled');predicates.push(row=>row.status?.toLowerCase()!=='cancelled');return this;},
      eq(col,val){predicates.push(row=>row[col]===val);return this;},
      abortSignal(){return Promise.resolve({count:rows.filter(row=>predicates.every(p=>p(row))).length,error:null});},
    };
    return readHomeUpcomingVisitCount({from(name){assert.equal(name,'site_visits');return query;}},scope,signal);
  };
  const upcoming=rows.filter(v=>!v.deleted_at&&v.attended===null&&v.visit_date>=range.start&&v.visit_date<=range.until);
  assert.equal(await run(range),upcoming.filter(v=>v.agent_key===own).length);
  // Delegated register access alone must not widen the default Home scope.
  assert.equal(await run({...range,agentKey:another}),1);
  assert.equal(await run({...range,allVisible:true}),upcoming.length);
});
