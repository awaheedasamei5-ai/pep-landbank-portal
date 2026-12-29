import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';

const hook=registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.startsWith('file:')&&specifier.startsWith('.')&&!specifier.endsWith('.ts')&&existsSync(new URL(specifier+'.ts',context.parentURL))) return next(specifier+'.ts',context);
  return next(specifier,context);
}});
const {readLeadActivity,LEAD_ACTIVITY_COLUMNS}=await import('../src/webnext/features/pipeline/lib/readLeadActivity.ts').finally(()=>hook.deregister());
const lead='fixture-only-client';
const columns=['id','agent_key','agent_name','client','action','detail','note','method','follow','outcome','call_started_at','call_ended_at','created_at','lead_id'];
const records=Array.from({length:1001},(_,i)=>({
  id:'fixture-'+String(i).padStart(4,'0'),lead_id:lead,agent_key:'fixture-staff',agent_name:'Fictional staff',
  client:'Fictional buyer',action:'Called',detail:'Recorded detail',note:'Reviewed note',method:'Phone',
  follow:'2027-01-05',outcome:'Reached',call_started_at:i===0?'2026-12-27T08:00:00Z':null,call_ended_at:i===0?'2026-12-27T08:02:00Z':null,
  created_at:i<500?'2026-12-27T08:00:00Z':'2026-12-26T08:00:00Z'
}));
function fixture({cap=250,rows=records,alter,failAt=-1}={}){
  const requests=[];
  const db=createClient('http://127.0.0.1:21796','fictional',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(url,init)=>{
    const u=new URL(url),p=u.searchParams,headers=new Headers(init.headers),offset=Number(p.get('offset')),limit=Number(p.get('limit'));
    assert.equal(u.pathname,'/rest/v1/activity_log');assert.equal(p.get('select'),columns.join(','));
    assert.equal(p.get('lead_id'),'eq.'+lead);assert.equal(p.get('order'),'created_at.desc,id.asc');
    assert.match(headers.get('prefer'),/count=exact/);assert.equal(limit,250);
    requests.push({offset,limit});
    if(offset===failAt)return Response.json({message:'fictional transient failure'},{status:503});
    let page={rows:structuredClone(rows.slice(offset,offset+Math.min(cap,limit))),total:rows.length};
    if(alter)page=alter(page,offset);
    return Response.json(page.rows,{headers:{'content-range':page.total===null?'*/*':(page.rows.length?offset+'-'+(offset+page.rows.length-1):'*')+'/'+page.total}});
  }}});
  return {db,requests};
}
test('exact projected API requests walk 1001 rows and retain all mapped fields, including ties and call timing',async()=>{
  assert.equal(LEAD_ACTIVITY_COLUMNS,columns.join(','));
  const f=fixture(),result=await readLeadActivity(f.db,lead);
  assert.equal(result.length,1001);
  assert.deepEqual(result.map(x=>x.id),records.map(x=>x.id));
  assert.deepEqual(f.requests.map(x=>x.offset),[0,250,500,750,1000]);
  assert.deepEqual(result[0],{
    id:records[0].id,agentKey:'fixture-staff',agentName:'Fictional staff',client:'Fictional buyer',action:'Called',detail:'Recorded detail',
    note:'Reviewed note',method:'Phone',follow:'2027-01-05',outcome:'Reached',callStartedAt:'2026-12-27T08:00:00Z',
    callEndedAt:'2026-12-27T08:02:00Z',createdAt:'2026-12-27T08:00:00Z',leadId:lead
  });
  assert.equal(result[1].callStartedAt,null);
});
test('lower provider cap advances by actual rows, not requested limit',async()=>{
  const f=fixture({cap:137}),result=await readLeadActivity(f.db,lead);
  assert.equal(result.length,1001);
  assert.deepEqual(f.requests.map(x=>x.offset),[0,137,274,411,548,685,822,959]);
});
test('verified empty history remains empty; invalid missing lead does not read',async()=>{
  const f=fixture({rows:[]});
  assert.deepEqual(await readLeadActivity(f.db,lead),[]);assert.equal(f.requests.length,1);
  await assert.rejects(()=>readLeadActivity(f.db,''),/Select a client/);assert.equal(f.requests.length,1);
});
for(const [label,alter] of [
  ['changing count',(p,o)=>({...p,total:p.total+(o?1:0)})],
  ['unverified count',p=>({...p,total:null})],
  ['premature empty',(p,o)=>o?{...p,rows:[]}:p],
  ['duplicate id',(p,o)=>o?{...p,rows:[records[0],...p.rows.slice(1)]}:p],
  ['foreign lead',(p,o)=>o?{...p,rows:[{...p.rows[0],lead_id:'another-lead'},...p.rows.slice(1)]}:p],
  ['non-string id',(p,o)=>o?{...p,rows:[{...p.rows[0],id:5},...p.rows.slice(1)]}:p],
]){
  test(label+' fails closed rather than returning partial rows',async()=>{
    const f=fixture({alter});await assert.rejects(()=>readLeadActivity(f.db,lead),/could not be (loaded completely|verified)/);
  });
}
test('second request failure does not return first page',async()=>{
  const f=fixture({failAt:250});await assert.rejects(()=>readLeadActivity(f.db,lead),/complete client activity could not be loaded/);
});
test('active data source delegates to tested reader; both existing consumers retain scope',()=>{
  const source=readFileSync('src/webnext/data/source.ts','utf8');
  const pipeline=readFileSync('src/webnext/features/pipeline/hooks/useLead.ts','utf8');
  const clients=readFileSync('src/webnext/features/clients/hooks/useClientRelatedData.ts','utf8');
  assert.match(source,/activityLog: \{\s*async listForLead\(leadId, signal\) \{\s*return readLeadActivity\(requireClient\(\), leadId, signal\)/);
  assert.match(pipeline,/activityForLead', leadId, viewer\?\.key, viewer\?\.role, demoMode/);
  assert.match(clients,/clientRelatedData', agentKey, role, clientLeadIds, demoMode/);
});

test('abort before start, during an in-flight page, and in SDK retry wait never starts another page', async () => {
  for (const mode of ['before', 'inflight', 'retry-wait']) {
    const controller = new AbortController();
    const requests = [];
    const db = createClient('http://127.0.0.1:21796','fictional',{
      auth:{persistSession:false,autoRefreshToken:false},
      global:{fetch:async(url,init)=>{
        init.signal?.throwIfAborted(); // Real fetch rejects before network when already aborted.
        assert.equal(init.signal, controller.signal);
        const offset=Number(new URL(url).searchParams.get('offset'));
        requests.push(offset);
        if(offset===250){
          if(mode==='inflight'){
            controller.abort();
            init.signal.throwIfAborted();
          }
          if(mode==='retry-wait'){
            setTimeout(()=>controller.abort(),30);
            return Response.json({message:'fictional retry'}, {status:503,headers:{'Retry-After':'10'}});
          }
        }
        const part=records.slice(offset,offset+250);
        return Response.json(part,{headers:{'content-range':offset+'-'+(offset+part.length-1)+'/'+records.length}});
      }}
    });
    if(mode==='before') controller.abort();
    await assert.rejects(()=>readLeadActivity(db,lead,controller.signal), error=>error.name==='AbortError');
    assert.deepEqual(requests, mode==='before'?[]:[0,250], mode);
  }
});
