import assert from 'node:assert/strict';
import test from 'node:test';
import { allPages, readByIds } from '../src/webnext/features/site-visits/lib/reportPaging.ts';

const rows = Array.from({length: 1001}, (_, id) => ({ id: String(id) }));

test('uses the actual row count as the next offset under a smaller REST cap', async () => {
  const calls = [];
  const found = await allPages('visits', (row) => row.id, async (a,b,exact) => {
    calls.push([a,b,exact]);
    return { data: rows.slice(a,a+400), error:null, count:exact?rows.length:null };
  });
  assert.deepEqual(calls, [[0,999,true],[400,1399,false],[800,1799,false]]);
  assert.deepEqual(found,rows);
});

test('keeps a complete 0 distinct from a missing count, truncated page or duplicate', async () => {
  assert.deepEqual(await allPages('visits',(row)=>row.id,async()=>({data:[],error:null,count:0})),[]);
  await assert.rejects(allPages('visits',(row)=>row.id,async()=>({data:[],error:null,count:null})),/complete visits/);
  await assert.rejects(allPages('visits',(row)=>row.id,async(a)=>({data:a?[]:rows.slice(0,400),error:null,count:a?null:rows.length})),/complete visits/);
  await assert.rejects(allPages('visits',(row)=>row.id,async(a)=>({data:rows.slice(0,400),error:null,count:a?null:rows.length})),/changed while loading/);
});

test('does not return partial totals when a subsequent payment page fails', async () => {
  await assert.rejects(allPages('payments',(row)=>row.id,async(a)=>a?
    {data:null,error:{message:'page unavailable'},count:null}:
    {data:rows.slice(0,1000),error:null,count:1001}),/Could not read payments: page unavailable/);
});

test('fetches bounded groups concurrently and preserves input order', async () => {
  let active = 0;
  let peak = 0;
  const found = await readByIds(rows.map((row)=>row.id),async(ids)=>{
    assert.ok(ids.length>0&&ids.length<=100);
    peak=Math.max(peak,++active);
    await new Promise((resolve)=>setTimeout(resolve,ids[0]==='0'?2:0));
    active--;
    return ids;
  });
  assert.equal(peak,2);
  assert.deepEqual(found,rows.map((row)=>row.id));
});
