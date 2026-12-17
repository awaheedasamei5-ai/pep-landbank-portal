import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { readAttendedPipelineLeadOwners } from '../src/webnext/features/site-visits/lib/readAttendedPipelineLeadOwners.ts';

const id=(n)=>'b2000000-0000-4000-8000-'+String(n).padStart(12,'0');
const active={id:id(1),agent_key:'staff-a',deleted_at:null}, transferred={id:id(2),agent_key:'staff-b',deleted_at:null};
const company={id:id(3),agent_key:'company',deleted_at:null}, archived={id:id(4),agent_key:'staff-a',deleted_at:'2026-12-01'};
const outside={id:id(100),agent_key:'staff-a',deleted_at:null};
const staff={key:'staff-a',role:'agent'}, manager={key:'lead-manager',role:'manager'};
const signal=new AbortController().signal;

function fixture({ rows=[active,transferred,company,archived,outside], fail, cap=8 }={}) {
  const calls=[];
  const db=createClient('http://127.0.0.1:21569','fixture',{global:{fetch:async(url,init)=>{
    const p=new URL(url).searchParams;
    assert.equal(p.get('select'),'id,agent_key,deleted_at');
    assert.equal(p.get('order'),'id.asc');
    assert.equal(p.get('deleted_at'),'is.null');
    assert.match(new Headers(init.headers).get('prefer'),/count=exact/);
    assert.equal(init.signal,signal);
    const ids=p.get('id').slice(4,-1).split(',');
    const owner=p.get('agent_key')?.slice(3)??null, offset=Number(p.get('offset'));
    assert.ok(ids.length<=75);
    calls.push({ids,owner,offset});
    if (fail==='offline'&&ids.includes(id(80))) return Response.json({message:'fixture batch unavailable'},{status:504});
    if (fail==='foreign') return Response.json([outside],{headers:{'content-range':'0-0/1'}});
    if (fail==='malformed') return Response.json([null],{headers:{'content-range':'0-0/1'}});
    const visible=rows.filter(r=>ids.includes(r.id)&&!r.deleted_at&&(!owner||r.agent_key===owner));
    const data=visible.slice(offset,offset+cap);
    if(fail==='missing-count')return Response.json(data);
    if(fail==='changed-count'&&offset>0)return Response.json(data,{headers:{'content-range':'0-0/'+(visible.length+1)}});
    return Response.json(data,{headers:{'content-range':(data.length?offset+'-'+(offset+data.length-1):'*')+'/'+visible.length}});
  }},auth:{persistSession:false,autoRefreshToken:false}});
  return {db,calls};
}

test('membership matches original Staff and Management ownership, including transfers and archive', async()=>{
  const {db,calls}=fixture();
  const ids=[id(4),id(3),id(2),id(1),id(1),id(55)];
  assert.deepEqual(await readAttendedPipelineLeadOwners(db,ids,staff,'staff-b',signal),{[id(1)]:'staff-a'});
  assert.deepEqual(await readAttendedPipelineLeadOwners(db,ids,manager,'staff-b',signal),{[id(2)]:'staff-b'});
  assert.deepEqual(await readAttendedPipelineLeadOwners(db,ids,manager,null,signal),{[id(1)]:'staff-a',[id(2)]:'staff-b',[id(3)]:'company'});
  assert.deepEqual(calls.map(c=>c.owner),['staff-a','staff-b',null]);
  for(const {ids:requested} of calls)assert.deepEqual(requested,[id(1),id(2),id(3),id(4),id(55)]);
});

test('empty, malformed or unauthorized inputs make no lead reads',async()=>{
  const {db,calls}=fixture();
  assert.deepEqual(await readAttendedPipelineLeadOwners(db,[],staff,null,signal),{});
  await assert.rejects(()=>readAttendedPipelineLeadOwners(db,['not-an-id'],staff,null,signal),/could not be verified/);
  await assert.rejects(()=>readAttendedPipelineLeadOwners(db,[id(1)],{key:'company',role:'agent'},null,signal),/unavailable/);
  assert.deepEqual(calls,[]);
});

test('bounded shards respect exact counts, and partial or invalid reads fail closed',async()=>{
  const rows=Array.from({length:84},(_,i)=>({id:id(i+1),agent_key:'staff-a',deleted_at:null}));
  const {db,calls}=fixture({rows,cap:10});
  const ids=rows.map(r=>r.id);
  assert.equal(Object.keys(await readAttendedPipelineLeadOwners(db,ids,staff,null,signal)).length,84);
  assert.equal(calls.filter(c=>c.offset===0).length,2);
  for(const mode of ['offline','foreign','malformed','missing-count','changed-count']){
    const bad=fixture({rows,cap:10,fail:mode});
    await assert.rejects(()=>readAttendedPipelineLeadOwners(bad.db,ids,staff,null,signal));
  }
});
