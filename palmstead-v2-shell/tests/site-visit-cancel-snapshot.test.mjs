import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createClient} from '@supabase/supabase-js';
import {VisitCancellationConflict,writeCancelledSiteVisit} from '../src/webnext/features/site-visits/lib/cancelVisit.ts';

const expected={id:'b3000000-0000-4000-8000-000000000001',agentKey:'agent-a',visitDate:'2026-12-20',visitTime:'Sunday 12:00pm',rescheduledAt:null,leadId:null,attended:null,status:'Pending',deletedAt:null};
const actor={key:'fixture-manager',name:'Fictional Manager'},now='2026-12-17T15:42:00.500Z';
const saved={id:expected.id,agent_key:'agent-a',visit_date:expected.visitDate,visit_time:expected.visitTime,deleted_at:'2026-12-17T15:42:00.5+00:00',deleted_by:actor.key,cancellation_reason:'Fixture reason'};

function fixture(response){
  const calls=[];
  const db=createClient('http://127.0.0.1:21569','fixture',{global:{fetch:async(url,init)=>{
    const u=new URL(url);
    assert.equal(u.pathname,'/rest/v1/site_visits');
    assert.equal(init.method,'PATCH');
    calls.push({query:Object.fromEntries(u.searchParams),body:JSON.parse(init.body)});
    return Response.json(response);
  }},auth:{persistSession:false,autoRefreshToken:false}});
  return {db,calls};
}
test('cancellation matches the captured active appointment in one write; only audit columns change',async()=>{
  const {db,calls}=fixture(saved);
  assert.deepEqual(await writeCancelledSiteVisit(db,expected,' Fixture reason ',actor,now),saved);
  assert.deepEqual(calls,[{query:{id:'eq.'+expected.id,deleted_at:'is.null',agent_key:'eq.agent-a',
    visit_date:'eq.2026-12-20',visit_time:'eq.Sunday 12:00pm',rescheduled_at:'is.null',lead_id:'is.null',
    attended:'is.null',or:'(status.eq.Pending,status.is.null)',select:'*'},
    body:{deleted_at:now,deleted_by:actor.key,deleted_by_name:actor.name,cancellation_reason:'Fixture reason'}}]);
});
test('a vanished or altered result is not treated as a successful cancellation',async()=>{
  for (const response of [[],{...saved,deleted_at:null},{...saved,cancellation_reason:'different notice'},{...saved,visit_date:'2026-12-21'}]){
    const {db,calls}=fixture(response);
    await assert.rejects(()=>writeCancelledSiteVisit(db,expected,'Fixture reason',actor,now),
      Array.isArray(response)?VisitCancellationConflict:/could not be verified/);
    assert.equal(calls.length,1);
  }
  const {db,calls}=fixture(saved);
  await assert.rejects(()=>writeCancelledSiteVisit(db,{...expected,deletedAt:now},'Fixture reason',actor,now),VisitCancellationConflict);
  await assert.rejects(()=>writeCancelledSiteVisit(db,expected,'  ',actor,now),/reason is required/);
  assert.equal(calls.length,0);
});
