import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { QueryClient, QueryObserver, onlineManager } from "@tanstack/react-query";
import { saveFreshReport } from "../src/webnext/shared/lib/saveFreshSalesReport.ts";

const fixture=Symbol.for("palmstead.payroll.report.refresh");
const binding=`globalThis[Symbol.for(${JSON.stringify(Symbol.keyFor(fixture))})]`;
const moduleFor=source=>({url:`data:text/javascript,${encodeURIComponent(source)}`,shortCircuit:true});
const resolution=registerHooks({resolve(specifier,context,next){
  if (/\/use-finance-(realtime|payroll)\.ts$/.test(context.parentURL??"")) {
    if(specifier==="react")return moduleFor(`export const useEffect=(fn)=>{${binding}.cleanup=fn()};`);
    if(specifier==="@tanstack/react-query")return moduleFor(`export const useQueryClient=()=>${binding}.qc; export const useMutation=options=>options; export const useQuery=options=>options;`);
    if(specifier==="@/lib/supabase.client")return moduleFor(`export const requireSupabase=()=>${binding}.client;`);
  }
  return next(specifier,context);
}});
const { useFinanceRealtime }=await import("../src/app/(main)/dashboard/finance/_components/use-finance-realtime.ts");
const { useGeneratePayrollRun, useSignOffPayrollRun }=await import("../src/app/(main)/dashboard/finance/_components/use-finance-payroll.ts");
const range={start:"2026-12-01",end:"2026-12-31"};
const key=["report-payroll",{startMonth:"2026-12",endMonth:"2026-12"}];
const initial=[{net:400,status:"draft"}];
const updated=[{net:450,status:"signed_off"}];
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve};};
function install(t) {
  const qc=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
  qc.mount();
  const callbacks=new Map(), calls=[];
  let joins=0, leaves=0;
  const channel={
    on(_kind,filter,fn){callbacks.set(filter.table,fn);return channel;},
    subscribe(){joins++;return channel;},
  };
  const state={qc,client:{channel(){return channel;},removeChannel(){leaves++;},async rpc(name,args){calls.push([name,args]);return {data:"fixture-run",error:null}}}};
  globalThis[fixture]=state;
  useFinanceRealtime();
  qc.setQueryData(key,initial);
  qc.setQueryData(["payroll-runs"],[]);
  qc.setQueryData(["payroll-run-lines","fixture-run"],[]);
  qc.setQueryData(["report-payments",range,"company"],[]);
  t.after(()=>{state.cleanup();assert.equal(joins,1);assert.equal(leaves,1);qc.clear();qc.unmount();delete globalThis[fixture];});
  return {qc,callbacks,calls};
}
function guards(qc,displayed,build,save){
  return saveFreshReport({sources:[{displayed,read:()=>qc.getQueryState(key)}],build,save});
}
for(const [table,legacy] of [["payroll_runs",["payroll-runs"]],["payroll_run_lines",["payroll-run-lines","fixture-run"]]]){
  test(`${table} refreshes the same report source and blocks an in-flight old PDF`,async t=>{
    const {qc,callbacks}=install(t);
    const pending=deferred();
    const observer=new QueryObserver(qc,{queryKey:key,queryFn:()=>pending.promise,staleTime:Infinity});
    const stop=observer.subscribe(()=>{});t.after(stop);
    const build=deferred();let saved=0;
    const attempt=guards(qc,initial,()=>build.promise,()=>saved++);
    callbacks.get(table)();
    assert.equal(qc.getQueryState(legacy).isInvalidated,true);
    assert.equal(qc.getQueryState(key).isInvalidated,true);
    assert.equal(qc.getQueryState(key).fetchStatus,"fetching");
    assert.equal(qc.getQueryState(["report-payments",range,"company"]).isInvalidated,false);
    build.resolve({fixture:"old"});
    await assert.rejects(attempt,/changed while/);assert.equal(saved,0);
    pending.resolve(updated);
    await observer.refetch({cancelRefetch:false});
    assert.deepEqual(qc.getQueryData(key),updated);
    await guards(qc,qc.getQueryData(key),async()=>({fixture:"fresh"}),()=>saved++);
    assert.equal(saved,1);
  });
}
test("unrelated budget changes do not force payroll reports to refresh",async t=>{
  const {qc,callbacks}=install(t);
  let saved=0;
  await guards(qc,initial,async()=>{callbacks.get("finance_budgets")();return {}},()=>saved++);
  assert.equal(saved,1);
  assert.equal(qc.getQueryState(key).isInvalidated,false);
});
test("offline payroll invalidation leaves stale report unsavable until refresh",async t=>{
  const {qc,callbacks}=install(t);
  const observer=new QueryObserver(qc,{queryKey:key,queryFn:async()=>updated,staleTime:Infinity});
  const stop=observer.subscribe(()=>{});t.after(stop);
  onlineManager.setOnline(false);
  t.after(()=>onlineManager.setOnline(true));
  callbacks.get("payroll_runs")();
  assert.equal(qc.getQueryState(key).fetchStatus,"paused");
  await assert.rejects(guards(qc,initial,async()=>({}),()=>assert.fail("stale PDF saved")),/updating or unavailable/);
});
test("failed payroll refresh cannot export its retained older data",async t=>{
  const {qc,callbacks}=install(t);
  const observer=new QueryObserver(qc,{queryKey:key,queryFn:async()=>{throw new Error("fictional read failed")},staleTime:Infinity});
  const stop=observer.subscribe(()=>{});t.after(stop);
  callbacks.get("payroll_run_lines")();
  await observer.refetch({cancelRefetch:false});
  assert.equal(qc.getQueryState(key).status,"error");
  assert.deepEqual(qc.getQueryData(key),initial);
  await assert.rejects(guards(qc,initial,async()=>({}),()=>assert.fail("stale PDF saved")),/updating or unavailable/);
});
test("generation and sign-off callbacks invalidate saved report periods after confirmed success",async t=>{
  const {qc,calls}=install(t);
  for(const [hook,arg,rpc] of [[useGeneratePayrollRun,"2026-12","generate_payroll_run"],[useSignOffPayrollRun,"fixture-run","sign_off_payroll_run"]]){
    qc.setQueryData(key,[{net:400}]);
    const mutation=hook();
    const result=await mutation.mutationFn(arg);
    await mutation.onSuccess(result,arg);
    assert.equal(calls.at(-1)[0],rpc);
    assert.equal(qc.getQueryState(key).isInvalidated,true);
  }
});
test.after(()=>resolution.deregister());
