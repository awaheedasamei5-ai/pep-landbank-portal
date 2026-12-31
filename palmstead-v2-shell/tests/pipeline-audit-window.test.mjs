import test from 'node:test';
import assert from 'node:assert/strict';
import { AUDIT_SUMMARY_COLUMNS, readAuditWindow, readLeadAudit } from '../src/webnext/features/pipeline/lib/readLeadAudit.ts';

const date = '2026-12-31T06:00:00.123456+00:00';
const record = (id, type='lead', entity='L', created_at=date) => ({ id, entity_type:type, entity_id:entity, created_at, summary:'Event '+id });
function fixture(rows, change = x => x, cap=137) {
  const calls=[];
  const client={from(table) {
    assert.equal(table,'audit_events'); let scope, type, start, end, signal; const order=[];
    const q={
      select(columns,options){assert.equal(columns,AUDIT_SUMMARY_COLUMNS);assert.deepEqual(options,{count:'exact'});return q;},
      eq(k,v){assert.equal(k,'entity_type');type=v;return q;},
      in(k,v){assert.equal(k,'entity_id');scope=v;assert.ok(v.length<=75);return q;},
      order(k,o){order.push([k,o]);return q;},
      range(a,b){start=a;end=b;return q;},
      abortSignal(s){signal=s;return q;},
      then(resolve,reject){return Promise.resolve().then(()=>{
        signal.throwIfAborted();assert.deepEqual(order,[['created_at',{ascending:false}],['id',{ascending:true}]]);
        assert.equal(end,199);calls.push({start,type,scope});
        const matched=rows.filter(r=>r.entity_type===type&&scope.includes(r.entity_id)).sort((a,b)=>b.created_at.localeCompare(a.created_at)||a.id-b.id);
        return change({data:matched.slice(start,Math.min(end+1,start+cap)),count:matched.length,error:null},start,type,signal);
      }).then(resolve,reject);}
    };return q;
  }};
  return {client,calls};
}
test('latest 200 from tied 205 events survive provider cap137, exact scope and metadata only',async()=>{
  const {client,calls}=fixture([...Array.from({length:205},(_,i)=>record(205-i)),record(999,'lead','foreign'),record(998,'payment','L')]);
  const events=await readAuditWindow(client,'lead',['L'],new AbortController().signal);
  assert.deepEqual(events.map(x=>x.id),Array.from({length:200},(_,i)=>i+1));
  assert.deepEqual(calls.map(x=>x.start),[0,137]);
});
test('empty and short histories are legitimate; bad count, repeats, foreign rows and partial pages fail',async()=>{
  const rows=Array.from({length:205},(_,i)=>record(i+1));
  const signal=new AbortController().signal;
  assert.deepEqual(await readAuditWindow(fixture([]).client,'lead',['L'],signal),[]);
  assert.equal((await readAuditWindow(fixture(rows.slice(0,5)).client,'lead',['L'],signal)).length,5);
  for(const change of [
    (p,o)=>o?{...p,data:[]}:p,
    (p,o)=>o?{...p,count:206}:p,
    (p,o)=>o?{...p,data:[record(137),...p.data.slice(1)]}:p,
    (p,o)=>o?{...p,data:[record(138,'lead','foreign'),...p.data.slice(1)]}:p,
    (p,o)=>o?{...p,data:p.data.reverse()}:p,
    (p,o)=>o?{...p,error:{message:'failed'}}:p,
  ]) await assert.rejects(readAuditWindow(fixture(rows,change).client,'lead',['L'],signal),/verify/);
});
test('1,001 payment IDs across 75-ID shards preserve a global 200-event window plus lead 200',async()=>{
  const ids=Array.from({length:1001},(_,i)=>'P'+String(i).padStart(4,'0'));
  const rows=[...Array.from({length:205},(_,i)=>record(i+1)),...ids.map((p,i)=>record(i+1000,'payment',p))];
  const {client,calls}=fixture(rows);
  const result=await readLeadAudit('L',[...ids,ids[0]],(type,scope,signal)=>readAuditWindow(client,type,scope,signal),new AbortController().signal);
  assert.equal(result.length,400);assert.deepEqual(result.map(r=>r.id),[...Array.from({length:200},(_,i)=>i+1),...Array.from({length:200},(_,i)=>1000+i)]);
  assert.equal(calls.filter(c=>c.type==='payment').length,14);
  assert.deepEqual(calls.filter(c=>c.type==='payment').flatMap(c=>c.scope),ids);
});
test('merge compares true timestamps down to microseconds across shards',async()=>{
  const event=(id,createdAt,entityType,entityId)=>({id,createdAt,summary:'x',entityType,entityId});
  const result=await readLeadAudit('L',['P'],async(type)=>type==='lead'?[event(1,'2026-12-31T06:00:00.123455Z','lead','L')]:[event(2,'2026-12-31T07:00:00.123456+01:00','payment','P')],new AbortController().signal);
  assert.deepEqual(result.map(r=>r.id),[2,1]);
});
test('aborted read starts no subsequent page, failed shard yields no partial window and retry succeeds',async()=>{
  const rows=Array.from({length:205},(_,i)=>record(i+1));
  const controller=new AbortController();
  const {client,calls}=fixture(rows,(p)=>{controller.abort();return p;});
  await assert.rejects(readAuditWindow(client,'lead',['L'],controller.signal),{name:'AbortError'});
  assert.equal(calls.length,1);
  const ids=Array.from({length:201},(_,i)=>'P'+String(i).padStart(3,'0'));
  let abortedSignal;
  await assert.rejects(readLeadAudit('L',ids,async(type,scope,signal)=>{
    if(type==='lead')return [];
    if(scope[0]==='P000')throw new Error('fixture failure');
    abortedSignal=signal;return [];
  },new AbortController().signal),/fixture failure/);
  assert.equal(abortedSignal.aborted,true);
  assert.equal((await readLeadAudit('L',ids,(type,scope,signal)=>readAuditWindow(fixture(rows).client,type,scope,signal),new AbortController().signal)).length,200);
});
