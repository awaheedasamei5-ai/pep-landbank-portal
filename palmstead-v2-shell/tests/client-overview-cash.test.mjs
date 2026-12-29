import test from 'node:test';
import assert from 'node:assert/strict';
import { formatEngagementCash, sumEngagementCashPesewas } from '../src/webnext/shared/lib/exactEngagementCash.ts';
import { matchesApprovedLedger, readCompleteRows } from '../src/webnext/shared/lib/scopedEngagementRead.ts';

test('exact display and period sum preserve every pesewa and reject unsafe aggregation', () => {
  assert.equal(formatEngagementCash(sumEngagementCashPesewas([{amount:0.1},{amount:0.2},{amount:1234.27}])), 'GHS 1,234.57');
  assert.equal(formatEngagementCash(sumEngagementCashPesewas([])), 'GHS 0.00');
  assert.equal(formatEngagementCash(-1), 'GHS -0.01');
  assert.equal(sumEngagementCashPesewas([{amount:NaN}]), null);
  assert.equal(sumEngagementCashPesewas([{amount:1.234}]), null);
  assert.equal(sumEngagementCashPesewas([{amount:Number.MAX_SAFE_INTEGER}]), null);
  assert.equal(sumEngagementCashPesewas([{amount:50_000_000_000_000},{amount:-50_000_000_000_000}]), null);
});
test('complete ledger beyond the cap yields the correct December cash; capped/read-failed result cannot verify', async () => {
  const rows = Array.from({length:1001}, (_,i)=>({id:String(i),leadId:'lead1',amount:i===1000?1234.57:1,date:i===1000?'2026-12-05':'2026-11-05'}));
  const leads=[{id:'lead1',amtPaid:2234.57}];
  const pageStarts=[];
  const full=await readCompleteRows(async (offset,limit)=>{
    pageStarts.push(offset);
    return {rows:rows.slice(offset,offset+Math.min(limit,137)),total:rows.length};
  }, row=>row.leadId==='lead1');
  assert.deepEqual(pageStarts,[0,137,274,411,548,685,822,959]);
  assert.equal(matchesApprovedLedger(leads,full),true);
  assert.equal(sumEngagementCashPesewas(full.filter(row=>row.date.startsWith('2026-12'))),123457);
  assert.equal(matchesApprovedLedger(leads,rows.slice(0,1000)),false);
  assert.equal(matchesApprovedLedger(leads,[]),false);
  assert.equal(matchesApprovedLedger([{id:'lead1',amtPaid:0}],[]),true);
  await assert.rejects(readCompleteRows(async offset=>({rows:offset?[]:rows.slice(0,137),total:1001}),()=>true),/completely/);
});
