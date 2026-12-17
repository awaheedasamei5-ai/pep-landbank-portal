import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { isAttendedPipelineVisit, readAttendedPipelineVisits } from '../src/webnext/features/site-visits/lib/readAttendedPipelineVisits.ts';

const range = { from: '2026-12-29', to: '2027-01-04' };

test('both Ghana calendar bounds are inclusive; only active attended linked visits match', () => {
  const base = {visitDate:range.from,attended:true,deletedAt:null,leadId:'lead'};
  assert.equal(isAttendedPipelineVisit(base,range),true);
  assert.equal(isAttendedPipelineVisit({...base,visitDate:range.to},range),true);
  for(const override of [{visitDate:'2026-12-28'},{visitDate:'2027-01-05'},{leadId:null},{attended:null},
      {attended:false},{deletedAt:'2026-12-29'}]) assert.equal(isAttendedPipelineVisit({...base,...override},range),false);
});

test('actual Supabase builder filters before paginating and verifies the exact count', async () => {
  const included = Array.from({length:1007},(_,i)=>({id:String(i),visit_date:i<700?range.to:range.from,attended:true,deleted_at:null,lead_id:'lead'}));
  const old = {id:'unrelated',visit_date:'2024-01-01',attended:true,deleted_at:null,lead_id:'lead'};
  const source = [...included, old];
  const controller=new AbortController(), offsets=[];
  const db=createClient('http://127.0.0.1:21569','fictional',{global:{fetch:async (url,init)=>{
    const p=new URL(url).searchParams;
    assert.equal(p.get('deleted_at'),'is.null');
    assert.equal(p.get('attended'),'eq.true');
    assert.equal(p.get('lead_id'),'not.is.null');
    assert.deepEqual(p.getAll('visit_date'),['gte.'+range.from,'lte.'+range.to]);
    assert.equal(p.get('order'),'visit_date.desc,id.asc');
    assert.match(new Headers(init.headers).get('prefer'),/count=exact/);
    assert.equal(init.signal,controller.signal);
    const subset=source.filter(row=>row.visit_date>=range.from&&row.visit_date<=range.to);
    const offset=Number(p.get('offset')),limit=Number(p.get('limit'));
    assert.equal(limit,500);
    offsets.push(offset);
    const page=subset.slice(offset,offset+361);
    return Response.json(page,{headers:{'content-range':offset+'-'+(offset+page.length-1)+'/'+subset.length}});
  }},auth:{persistSession:false,autoRefreshToken:false}});
  assert.deepEqual(await readAttendedPipelineVisits(db,range,controller.signal),included);
  assert.deepEqual(offsets,[0,361,722]);
});

test('a changed or incomplete count does not become an empty successful drilldown', async () => {
  let calls=0;
  const db=createClient('http://127.0.0.1:21569','fictional',{global:{fetch:async()=>{
    calls++;
    return Response.json([{id:String(calls)}],{headers:{'content-range':'0-0/'+(calls===1?2:3)}});
  }},auth:{persistSession:false,autoRefreshToken:false}});
  await assert.rejects(()=>readAttendedPipelineVisits(db,range,new AbortController().signal),/could not be verified/);
});
