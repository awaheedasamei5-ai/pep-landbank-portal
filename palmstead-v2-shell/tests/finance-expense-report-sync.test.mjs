import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { MutationObserver, QueryClient, QueryObserver } from '@tanstack/react-query';
import { saveFreshReport } from '../src/webnext/shared/lib/saveFreshSalesReport.ts';

const lane = Symbol.for('palmstead.finance-expense-sync');
const js = code => ({url:'data:text/javascript,'+encodeURIComponent(code),shortCircuit:true});
const binding = `globalThis[Symbol.for(${JSON.stringify(Symbol.keyFor(lane))})]`;
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/use-finance-expenses.ts')) {
      if (specifier === '@tanstack/react-query') return js(`export const useMutation = options => ${binding}.mutation(options); export const useQueryClient=()=>${binding}.qc; export const useQuery=()=>{};`);
      if (specifier === '@/lib/supabase.client') return js(`export const requireSupabase=()=>${binding}.sb;`);
    }
    return next(specifier,context);
  }
});
const {useDecideExpense,useLogExpense} = await import('../src/app/(main)/dashboard/finance/_components/use-finance-expenses.ts');
function gate() {let resolve;const promise = new Promise(r=>{resolve=r;});return {promise,resolve};}
function setup(t, fail=false) {
  const qc = new QueryClient({defaultOptions:{queries:{retry:false,staleTime:60_000}}});
  const reading = gate();
  const key = {list:['finance-expenses'], report:['report-expenses',{start:'2026-12-01',end:'2026-12-31'},'company'],overview:['finance-overview',true,'fixture-manager'], payments:['report-payments',{start:'2026-12-01',end:'2026-12-31'},'company']};
  let pending = true, recorded=false, writes=0;const called=[],unsubs=[];
  const view = slot => slot === 'report' || slot === 'list' ? [{amount:700,status:pending?'pending':'approved'},...(recorded?[{amount:1,status:'pending'}]:[])] : {total:slot==='payments'?1000:pending?0:700};
  for (const [slot, queryKey] of Object.entries(key)){
    qc.setQueryData(queryKey,view(slot));
    unsubs.push(new QueryObserver(qc,{queryKey,queryFn:async()=>{
      called.push(slot);
      if(slot==='report') await reading.promise;
      return view(slot);
    }}).subscribe(()=>{}));
  }
  qc.setQueryData(['report-expenses',{start:'2025-12-01',end:'2025-12-31'},'company'],[]);
  const sb = {from(table){
    assert.equal(table,'expenses');
    return {
      insert: async row=>{writes++;assert.equal(row.logged_by,'fixture-staff');recorded=true;return {error:null};},
      update: change=>({eq: async (k,v)=>{assert.equal(k,'id');assert.equal(v,'fictional-expense');writes++;
        if(fail)return {error: Error('fixture denied')};
        assert.equal(change.status,'approved');pending=false;return {error:null};}}),
    };
  }};
  globalThis[lane]={qc,sb,mutation:options=>new MutationObserver(qc,options)};
  t.after(()=>{reading.resolve();unsubs.forEach(stop=>stop());qc.clear();delete globalThis[lane];});
  return {qc,key,called,reading,writes:()=>writes};
}
const decision={expenseId:'fictional-expense',status:'approved',decisionNote:'',callerKey:'fixture-manager',callerName:'Fiction only'};
test('approval refreshes expense list, Financial summary and Expense report without blocking confirmation', async t=>{
  const e=setup(t);
  await useDecideExpense().mutate(decision);
  assert.equal(e.writes(),1);
  assert.equal(e.qc.getQueryData(e.key.list)[0].status,'approved');
  assert.equal(e.qc.getQueryData(e.key.overview).total,700);
  assert.ok(e.called.includes('report'));
  assert.equal(e.qc.getQueryState(e.key.report).fetchStatus,'fetching');
  let saved=false;
  await assert.rejects(saveFreshReport({sources:[{displayed:e.qc.getQueryData(e.key.report),read:()=>e.qc.getQueryState(e.key.report)}],
    build:async()=>({}),save:()=>{saved=true;}}),/updating or unavailable/);
  e.reading.resolve();
  await new Promise(r=>setImmediate(r));
  assert.equal(e.qc.getQueryData(e.key.report)[0].status,'approved');
  assert.ok(!saved&&!e.called.includes('payments'));
  assert.equal(e.qc.getQueryState(['report-expenses',{start:'2025-12-01',end:'2025-12-31'},'company']).isInvalidated,true);
});
test('failed decision never invalidates any financial report',async t=>{
  const e=setup(t,true);
  await assert.rejects(useDecideExpense().mutate(decision),/fixture denied/);
  assert.deepEqual(e.called,[]);
  assert.equal(e.qc.getQueryData(e.key.report)[0].status,'pending');
});
test('a new pending entry refreshes the list, reports and Overview pending count',async t=>{
  const e=setup(t);
  await useLogExpense('fixture-staff','Fiction only').mutate({category:'Fixture',amount:1,paymentMethod:'cash',expenseDate:'2026-12-06',description:'',receiptName:null,receiptData:null});
  assert.deepEqual(e.called.sort(),['list','overview','report']);
});
test.after(()=>hook.deregister());
