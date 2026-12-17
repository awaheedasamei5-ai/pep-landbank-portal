import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createClient} from '@supabase/supabase-js';
import {canRescheduleVisit,isSameVisitSlot,siteVisitClockValue,visitScheduleSnapshot,VisitRescheduleConflict,writeRescheduledSiteVisit} from '../src/webnext/features/site-visits/lib/rescheduleVisit.ts';

const old={id:'b3000000-0000-4000-8000-000000000001',agentKey:'fixture-a',visitDate:'2026-12-20',visitTime:'Sunday 12:00pm',rescheduledAt:null,leadId:null,attended:null,status:'Pending',deletedAt:null};
const actor={key:'fixture-manager',name:'Fictional Manager'}, now='2026-12-17T15:30:00.500Z';
const newDate='2026-12-21',newTime='09:15';
const saved={id:old.id,agent_key:old.agentKey,visit_date:newDate,visit_time:newTime,deleted_at:null,previous_visit_date:old.visitDate,rescheduled_at:'2026-12-17T15:30:00.5+00:00',status:'Rescheduled'};

test('normalize display labels for the time input, and do not reschedule the same slot',()=>{
  assert.equal(siteVisitClockValue(old.visitTime),'12:00');
  assert.equal(siteVisitClockValue('Monday 9:00am'),'09:00');
  assert.equal(siteVisitClockValue('23:43:37'),'23:43:37');
  assert.equal(siteVisitClockValue('24:00'),'');
  assert.equal(isSameVisitSlot(old,old.visitDate,'12:00:00'),true);
  assert.equal(isSameVisitSlot({...old,visitTime:null},old.visitDate,null),true);
  assert.equal(isSameVisitSlot(old,old.visitDate,'12:01'),false);
  assert.equal(isSameVisitSlot(old,newDate,'12:00'),false);
  assert.equal(canRescheduleVisit({...old,deletedAt:now}),false);
  assert.equal(canRescheduleVisit({...old,status:' CANCELED '}),false);
  assert.deepEqual(visitScheduleSnapshot({...old,contact:'not part of the snapshot'}),old);
});

function fixture(outcome){
  const reads=[];
  const db=createClient('http://127.0.0.1:21569','fixture',{global:{fetch:async(url,options)=>{
    const u=new URL(url);
    assert.equal(u.pathname,'/rest/v1/site_visits');
    assert.equal(options.method,'PATCH');
    reads.push({query:Object.fromEntries(u.searchParams),body:JSON.parse(options.body)});
    if(outcome==='missing')return Response.json([]);
    if(outcome==='duplicate')return Response.json({code:'23505',message:'duplicate key'},{status:409});
    if(outcome==='unverified')return Response.json({...saved,visit_date:'2026-12-22'});
    return Response.json(saved);
  }},auth:{persistSession:false,autoRefreshToken:false}});
  return {db,reads};
}

test('the only write atomically matches the active snapshot and records the observed previous date',async()=>{
  const {db,reads}=fixture();
  assert.deepEqual(await writeRescheduledSiteVisit(db,old,newDate,newTime,actor,now),saved);
  assert.deepEqual(reads,[{query:{id:'eq.'+old.id,deleted_at:'is.null',agent_key:'eq.fixture-a',
    visit_date:'eq.2026-12-20',visit_time:'eq.Sunday 12:00pm',rescheduled_at:'is.null',lead_id:'is.null',
    attended:'is.null',or:'(status.eq.Pending,status.is.null)',select:'*'},
    body:{visit_date:newDate,visit_time:newTime,status:'Rescheduled',previous_visit_date:old.visitDate,
      rescheduled_at:now,rescheduled_by:actor.key,rescheduled_by_name:actor.name}}]);
});

test('a zero-row race, duplicate, or unverified response does not produce success',async()=>{
  for(const [response,expected]of [['missing',VisitRescheduleConflict],['duplicate',{code:'23505'}],['unverified',/could not be verified/]]){
    const {db,reads}=fixture(response);
    await assert.rejects(()=>writeRescheduledSiteVisit(db,old,newDate,newTime,actor,now),expected);
    assert.equal(reads.length,1);
  }
  const {db,reads}=fixture();
  await assert.rejects(()=>writeRescheduledSiteVisit(db,old,old.visitDate,'12:00',actor,now),/unchanged/);
  await assert.rejects(()=>writeRescheduledSiteVisit(db,{...old,deletedAt:now},newDate,newTime,actor,now),VisitRescheduleConflict);
  assert.equal(reads.length,0);
});
