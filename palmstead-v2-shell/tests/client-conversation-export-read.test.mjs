import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';
const hook=registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.startsWith('file:')&&specifier.startsWith('.')&&!specifier.endsWith('.ts')&&existsSync(new URL(specifier+'.ts',context.parentURL))) return next(specifier+'.ts',context);
  return next(specifier,context);
}});
const {readLeadConversations,readConversationAuthorNames}=await import('../src/webnext/features/pipeline/lib/readLeadConversations.ts').finally(()=>hook.deregister());
const id=n=>'ca101010-1234-4abc-8010-'+String(n).padStart(12,'0');
const leads=Array.from({length:80},(_,i)=>id(i+1));
const rows=Array.from({length:1001},(_,i)=>({id:id(1000+i),lead_id:leads[i%80],author_key:'staff-'+(i%3),channel:'call',body:'Fictional conversation '+i,next_action:null,next_action_date:null,created_at:'2026-12-29T07:00:00Z'}));
function fixture({cap=137,alter,abort,profiles=[{agent_key:'staff-0',name:'Fictional A'},{agent_key:'staff-1',name:'Fictional B'},{agent_key:'unrelated',name:'Do not fetch'}]}={}){
 const calls=[];
 const db=createClient('http://127.0.0.1:21796','fictional',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(url,init)=>{
  init.signal?.throwIfAborted();const u=new URL(url),p=u.searchParams,table=u.pathname.split('/').at(-1),offset=Number(p.get('offset')),limit=Number(p.get('limit')),field=table==='profiles'?'agent_key':'lead_id',ids=p.get(field).slice(4,-1).split(',');
  assert.ok(ids.length<=75);assert.equal(limit,250);assert.match(new Headers(init.headers).get('prefer'),/count=exact/);assert.ok(!p.get('select').includes('*'));
  let selected=(table==='profiles'?profiles:rows).filter(r=>ids.includes(r[field]));
  if(table==='profiles'){assert.equal(p.get('select'),'agent_key,name');assert.equal(p.get('order'),'agent_key.asc');selected=selected.sort((a,b)=>a.agent_key.localeCompare(b.agent_key));}
  else{assert.ok(['created_at.asc,id.asc','created_at.desc,id.desc'].includes(p.get('order')));selected=selected.sort((a,b)=>(p.get('order').includes('.asc')?1:-1)*a.id.localeCompare(b.id));}
  let part=selected.slice(offset,offset+Math.min(cap,limit)),total=selected.length;
  calls.push({table,offset,ids,rows:part.length});if(abort&&offset>0){abort.abort();init.signal.throwIfAborted();}
  if(alter)({part,total}=alter({table,part,total,offset}));
  return Response.json(part,{headers:{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+total}});
 }}});
 return {db,calls};
}
const signal=()=>new AbortController().signal;
test('1,001 conversations across 80 selected leads retain complete order beyond smaller API cap',async()=>{
 const f=fixture(),entries=await readLeadConversations(f.db,leads,signal(),{ascending:true,exportLimit:2500});
 assert.deepEqual(entries.map(x=>x.id),rows.map(x=>x.id));assert.ok(f.calls.some(x=>x.offset===137));
 const people=await readConversationAuthorNames(f.db,entries,signal());
 assert.deepEqual([...people],[['staff-0','Fictional A'],['staff-1','Fictional B']]);assert.ok(f.calls.filter(x=>x.table==='profiles').every(x=>!x.ids.includes('unrelated')));
});
test('timeline reverse ordering matches former behavior; absent author records fall back to original key',async()=>{
 const f=fixture({cap:1}),entries=await readLeadConversations(f.db,[leads[0]],signal());
 assert.deepEqual(entries.map(x=>x.id),rows.filter(x=>x.lead_id===leads[0]).reverse().map(x=>x.id));
 const names=await readConversationAuthorNames(f.db,entries,signal());assert.equal(names.get('staff-0'),'Fictional A');assert.equal(names.get('staff-2')??'staff-2','staff-2');
 assert.deepEqual(f.calls.filter(x=>x.table==='profiles').map(x=>x.offset),[0,1]);
});
test('no selected leads or authors means no requests',async()=>{
 const f=fixture();assert.deepEqual(await readLeadConversations(f.db,[],signal()),[]);assert.equal((await readConversationAuthorNames(f.db,[],signal())).size,0);assert.deepEqual(f.calls,[]);
});
for(const [label,alter] of [
 ['missing page',({part,total,offset})=>({part:offset?[]:part,total})],
 ['foreign lead',({part,total})=>({part:[{...part[0],lead_id:id(999)},...part.slice(1)],total})],
 ['changed total',({part,total,offset})=>({part,total:total+Number(offset>0)})],
])test(label+' prevents partial export',async()=>{const f=fixture({alter});await assert.rejects(readLeadConversations(f.db,leads,signal(),{ascending:true,exportLimit:2500}),/could not be (loaded completely|verified)/);});
test('export limit fails closed before reading every page',async()=>{const f=fixture();await assert.rejects(readLeadConversations(f.db,leads,signal(),{ascending:true,exportLimit:500}),/No partial PDF was saved/);assert.ok(f.calls.length<=2);});
test('aborted second page never starts third',async()=>{const abort=new AbortController(),f=fixture({cap:2,abort});await assert.rejects(readLeadConversations(f.db,[leads[0]],abort.signal),e=>e.name==='AbortError');assert.deepEqual(f.calls.map(x=>x.offset),[0,2]);});
