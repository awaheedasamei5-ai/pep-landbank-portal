import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';

const hook=registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.startsWith('file:')&&specifier.startsWith('.')&&!specifier.endsWith('.ts')&&existsSync(new URL(specifier+'.ts',context.parentURL))) return next(specifier+'.ts',context);
  return next(specifier,context);
}});
const h=await import('../src/webnext/features/clients/lib/readClientHistory.ts').finally(()=>hook.deregister());
const id=n=>'ca101010-1234-4abc-8010-'+String(n).padStart(12,'0');
const leads=Array.from({length:80},(_,i)=>id(i+1));
const date='2026-12-29T07:00:00Z';
const activity=(n,lead)=>({id:id(1000+n),lead_id:lead,created_at:date,agent_key:'fixture',agent_name:'Fictional staff',client:'Fictional client',action:'Called',detail:'Note',note:'Details',method:'Phone',follow:null,outcome:'Reached',call_started_at:date,call_ended_at:'2026-12-29T07:01:00Z'});
const generation=(n,lead)=>({id:id(3000+n),lead_id:lead,generated_at:date,generated_by:'fixture',generated_by_name:'Fictional staff',pdf_storage_path:'fictional/path.pdf',version_number_snapshot:4,voided_at:null,content_snapshot:[{text:'not needed'}],field_values_snapshot:{buyer:'not needed'}});
const request=(n,lead)=>({id:id(5000+n),lead_id:lead,created_at:date,client_name:'Fictional',requested_by:'fixture',requested_by_name:'Staff',status:'pending',client_kyc:'not needed'});
const contract=(n,lead)=>({id:id(7000+n),lead_id:lead,created_at:date,created_by:'fixture',created_by_name:'Staff',voided_at:null});
function fixture(records,{cap=137,alter,abort}={}){
 const calls=[];
 const db=createClient('http://127.0.0.1:21796','fictional',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(url,init)=>{
  init.signal?.throwIfAborted();
  const u=new URL(url),p=u.searchParams,table=u.pathname.split('/').at(-1),scope=p.get('lead_id'),offset=Number(p.get('offset')),limit=Number(p.get('limit')),fields=p.get('select').split(',');
  assert.match(scope,/^in\.\(/);const ids=scope.slice(4,-1).split(',');
  assert.ok(ids.length<=75);assert.equal(limit,250);assert.match(new Headers(init.headers).get('prefer'),/count=exact/);
  assert.equal(p.get('order'),table==='activity_log'?'lead_id.asc,created_at.desc,id.asc':table==='contract_generations'?'generated_at.desc,id.asc':'created_at.desc,id.asc');
  const matching=(records[table]??[]).filter(r=>ids.includes(r.lead_id)).sort((a,b)=>table==='activity_log'?(a.lead_id.localeCompare(b.lead_id)||a.id.localeCompare(b.id)):a.id.localeCompare(b.id));
  let part=matching.slice(offset,offset+Math.min(cap,limit)).map(r=>Object.fromEntries(fields.map(k=>[k,r[k]])));
  calls.push({table,ids,offset,fields,rows:part.length,bytes:Buffer.byteLength(JSON.stringify(part))});
  if(abort&&offset>0){abort.abort();init.signal.throwIfAborted();}
  let total=matching.length;if(alter){({part,total}=alter({part,total,offset,table,ids}));}
  return Response.json(part,{headers:{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+total}});
 }}});
 return {db,calls};
}
const signal=()=>new AbortController().signal;
test('20 lead histories use one counted request rather than 20 independent queries, preserving exact IDs',async()=>{
 const f=fixture({activity_log:leads.slice(0,20).flatMap((lead,i)=>[activity(i*2,lead),activity(i*2+1,lead)]).concat(activity(100,id(999)))});
 const data=await h.readClientActivity(f.db,[...leads.slice(0,20).reverse(),leads[0]],signal());
 assert.equal(f.calls.length,1);assert.equal(data.length,40);assert.deepEqual(data.map(x=>x.leadId),leads.slice(0,20).flatMap(x=>[x,x]));assert.equal(data[0].callEndedAt,'2026-12-29T07:01:00Z');
});
test('1001 activity records with provider cap 137 and two lead-ID shards are complete',async()=>{
 const rows=Array.from({length:1001},(_,i)=>activity(i,leads[i%80]));
 const f=fixture({activity_log:rows});const data=await h.readClientActivity(f.db,leads,signal());
 assert.equal(data.length,1001);assert.equal(new Set(data.map(x=>x.id)).size,1001);assert.ok(f.calls.some(x=>x.offset===137));
 assert.deepEqual(data.map(x=>x.id),rows.sort((a,b)=>a.lead_id.localeCompare(b.lead_id)||a.id.localeCompare(b.id)).map(x=>x.id));
});
test('contract metadata reads only the selected late records, avoiding snapshots and unrelated KYC',async()=>{
 const selected=leads[0],other=id(999);
 const generations=Array.from({length:1001},(_,i)=>generation(i,other)).concat(generation(1001,selected),generation(1002,selected));
 const f=fixture({contract_generations:generations,contract_requests:[request(1,other),request(2,selected)],contracts:[contract(1,other),contract(2,selected)]});
 const [g,r,c]=await Promise.all([h.readClientContractGenerations(f.db,[selected],signal()),h.readClientContractRequests(f.db,[selected],signal()),h.readClientContracts(f.db,[selected],signal())]);
 assert.deepEqual(g.map(x=>x.id),[id(4001),id(4002)]);assert.ok(g.every(x=>x.pdfStoragePath==='fictional/path.pdf'&&!('contentSnapshot'in x)&&!('fieldValuesSnapshot'in x)));
 assert.deepEqual(r.map(x=>x.id),[id(5002)]);assert.deepEqual(c.map(x=>x.id),[id(7002)]);assert.equal(f.calls.length,3);
 assert.ok(f.calls.every(x=>x.ids.length===1&&x.ids[0]===selected));assert.ok(f.calls.every(x=>!x.fields.includes('content_snapshot')&&!x.fields.includes('field_values_snapshot')&&!x.fields.includes('client_kyc')));
});
test('empty scope avoids requests, abort during second activity page cannot return partial results',async()=>{
 const rows=Array.from({length:1001},(_,i)=>activity(i,leads[0]));const abort=new AbortController();const f=fixture({activity_log:rows},{abort});
 assert.deepEqual(await h.readClientActivity(f.db,[],signal()),[]);assert.equal(f.calls.length,0);
 await assert.rejects(()=>h.readClientActivity(f.db,[leads[0]],abort.signal),e=>e.name==='AbortError');
 assert.deepEqual(f.calls.map(x=>x.offset),[0,137]);
});
for(const [label,alter] of [
 ['foreign lead',({part,total})=>({part:[{...part[0],lead_id:id(999)},...part.slice(1)],total})],
 ['incomplete page',({part,total,offset})=>({part:offset?[]:part,total})],
 ['changed count',({part,total,offset})=>({part,total:total+(offset?1:0)})],
])test(label+' fails closed',async()=>{
 const f=fixture({activity_log:Array.from({length:300},(_,i)=>activity(i,leads[0]))},{alter});
 await assert.rejects(()=>h.readClientActivity(f.db,[leads[0]],signal()),/could not be (verified|loaded completely)/);
});
