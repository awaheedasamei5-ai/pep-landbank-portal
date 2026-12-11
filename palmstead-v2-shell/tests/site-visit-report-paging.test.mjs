import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { allPages, readByIds } from '../src/webnext/features/site-visits/lib/reportPaging.ts';

const rows = Array.from({length: 1001}, (_, id) => ({ id: String(id) }));

test('uses the actual row count as the next offset under a smaller REST cap', async () => {
  const calls = [];
  const found = await allPages('visits', (row) => row.id, async (a,b,exact) => {
    calls.push([a,b,exact]);
    return { data: rows.slice(a,a+400), error:null, count:exact?rows.length:null };
  });
  assert.deepEqual(calls, [[0,999,true],[400,1399,true],[800,1799,true]]);
  assert.deepEqual(found,rows);
});

test('keeps a complete 0 distinct from a missing count, truncated page or duplicate', async () => {
  assert.deepEqual(await allPages('visits',(row)=>row.id,async()=>({data:[],error:null,count:0})),[]);
  await assert.rejects(allPages('visits',(row)=>row.id,async()=>({data:[],error:null,count:null})),/complete visits/);
  await assert.rejects(allPages('visits',(row)=>row.id,async(a)=>({data:a?[]:rows.slice(0,400),error:null,count:a?null:rows.length})),/complete visits/);
  await assert.rejects(allPages('visits',(row)=>row.id,async(a)=>({data:rows.slice(0,400),error:null,count:rows.length})),/changed while loading/);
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

test('a growing or shrinking evidence set cannot look like a complete report', async () => {
  for (const laterCount of [1000, 1002, null]) {
    await assert.rejects(allPages('approved payments',(row)=>row.id,async(a)=>a?
      {data:rows.slice(1000),error:null,count:laterCount}:
      {data:rows.slice(0,1000),error:null,count:1001}),/changed while loading|complete approved payments/);
  }
});

test('report export checks the committed filter and active account before saving', () => {
  const src=readFileSync(new URL('../src/app/(main)/dashboard/site-visits/reports/site-visit-reports-screen.tsx',import.meta.url),'utf8');
  assert.match(src,/reportReady=!!activeKey&&rangeReady&&valid&&report\.isSuccess&&!report\.isFetching/);
  assert.match(src,/useLayoutEffect\(\(\)=>\{\s*currentExport\.current=exportIdentity/);
  assert.match(src,/currentExport\.current===exportIdentity&&!!activeProfile\?\.active/);
  assert.match(src,/if\(!stillCurrent\(\)\)return;\s*await doc\.save/);
});
