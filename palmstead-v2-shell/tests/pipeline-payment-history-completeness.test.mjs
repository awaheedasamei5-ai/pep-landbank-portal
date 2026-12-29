import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createClient } from '@supabase/supabase-js';

const hook=registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.startsWith('file:')&&specifier.startsWith('.')&&!specifier.endsWith('.ts')&&existsSync(new URL(specifier+'.ts',context.parentURL))) return next(specifier+'.ts',context);
  return next(specifier,context);
}});
const {readPaymentsForVisibleLeads}=await import('../src/webnext/features/payments/lib/readPaymentEvidence.ts');
const {computeDepositStatus,computeMonthlySchedule}=await import('../src/webnext/features/pipeline/lib/pipelineLogic.ts').finally(()=>hook.deregister());
const id=n=>'cd102010-1234-4abc-8010-'+String(n).padStart(12,'0');
const lead=id(100),date='2026-12-01';
const rows=Array.from({length:1001},(_,i)=>({id:id(1000+i),lead_id:lead,agent_key:i%2?'current':'former',amount:i===1000?'10.23':i>=997?'10000.00':'0.01',status:i===997?'pending':i===998?'voided':i===999?'declined':'approved',payment_date:date,receipt_number:'FIX-'+i,receipt_proof_path:i===1000?'fictional/proof':null,paid_after_approval:i===1000?'20.20':null,balance_after_approval:i===1000?'979.80':null,contract_total_at_approval:i===1000?'1000':null}));
function fixture({cap=137,alter,abort}={}){
 const calls=[];
 const db=createClient('http://127.0.0.1:21796','fictional',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(url,init)=>{
  init.signal?.throwIfAborted();const u=new URL(url),p=u.searchParams,offset=Number(p.get('offset')),limit=Number(p.get('limit'));
  assert.equal(p.get('lead_id'),'in.('+lead+')');assert.equal(p.get('order'),'id.asc');assert.equal(limit,250);assert.match(new Headers(init.headers).get('prefer'),/count=exact/);
  assert.ok(p.get('select').includes('receipt_proof_path'));assert.ok(!p.get('select').includes('*'));assert.ok(!p.has('agent_key'));
  calls.push(offset);if(abort&&offset>0){abort.abort();init.signal.throwIfAborted();}
  let part=rows.slice(offset,offset+Math.min(cap,limit)),total=rows.length;
  if(alter)({part,total}=alter({part,total,offset}));
  return Response.json(part,{headers:{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+total}});
 }}});
 return {db,calls};
}
const config={fullPrice:1000,fullDiscount:0,halfPrice:500,halfDiscount:0,int3:0,int6:0,int9:0,int12:0,allocationThresholdPct:30,defaultDepositPct:30};
const deal={id:lead,plotType:'Full Plot',noPlots:1,unitPrice:1000,discount:0,paymentPlan:'6 Months',netTotal:1000,grandTotal:1000,depositTarget:100,date};
test('all 1001 visible payment entries including former-owner rows and final receipt evidence survive provider cap',async()=>{
 const f=fixture(),p=await readPaymentsForVisibleLeads(f.db,[lead],new AbortController().signal);
 assert.equal(p.length,1001);assert.deepEqual(p.map(x=>x.id),rows.map(x=>x.id));assert.deepEqual(f.calls,[0,137,274,411,548,685,822,959]);
 assert.equal(p.at(-1).receiptProofPath,'fictional/proof');assert.equal(p.at(-1).paidAfterApproval,20.2);assert.equal(p.at(-1).balanceAfterApproval,979.8);
 const d=computeDepositStatus(config,deal,p);
 assert.deepEqual(d,{target:100,paid:20.2,complete:false,remaining:79.8,clearedDate:null});
 assert.equal(computeMonthlySchedule(config,deal,p),null);
});
test('approved payments and legacy entries calculate the deposit crossing exactly at the pesewa',()=>{
 const approved=[{leadId:lead,status:'approved',date:'2026-12-01',amount:0.1},{leadId:lead,status:'approved',date:'2026-12-02',amount:0.2}];
 const decoys=['pending','voided','declined','needs_correction','unknown'].map(status=>({leadId:lead,status,date:'2026-11-30',amount:1000}));
 assert.deepEqual(computeDepositStatus(config,{...deal,depositTarget:0.3},[...approved,...decoys]),{target:0.3,paid:0.3,complete:true,remaining:0,clearedDate:'2026-12-02'});
 assert.equal(computeDepositStatus(config,deal,[{date,amount:1}]).paid,1);
});
test('nonapproved entries do not influence installment amounts, arrears or start date',()=>{
 const approved=[{leadId:lead,date:'2026-12-01',status:'approved',amount:100},{leadId:lead,date:'2026-12-05',status:'approved',amount:20}];
 const pending=['pending','voided','declined','needs_correction'].map(status=>({leadId:lead,status,date:'2026-11-01',amount:1000}));
 assert.deepEqual(computeMonthlySchedule(config,deal,[...pending,...approved]),computeMonthlySchedule(config,deal,approved));
 assert.equal(computeDepositStatus(config,deal,[...pending,...approved]).clearedDate,'2026-12-01');
});
test('incomplete, foreign, or aborted ledger cannot resolve with partial data',async()=>{
 for(const alter of [({part,total,offset})=>({part:offset?[]:part,total}),({part,total})=>({part:[{...part[0],lead_id:id(999)},...part.slice(1)],total})]){
  const f=fixture({alter});await assert.rejects(()=>readPaymentsForVisibleLeads(f.db,[lead],new AbortController().signal),/could not (be loaded completely|be verified)/);
 }
 const abort=new AbortController(),f=fixture({abort});await assert.rejects(()=>readPaymentsForVisibleLeads(f.db,[lead],abort.signal),e=>e.name==='AbortError');assert.deepEqual(f.calls,[0,137]);
});
