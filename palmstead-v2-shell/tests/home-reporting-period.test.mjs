import assert from "node:assert/strict";
import test from "node:test";
import {spawnSync} from "node:child_process";
import {registerHooks} from "node:module";
import {QueryClient, QueryObserver} from "@tanstack/react-query";
import {homeAccraMonth, homeCollectionTrend, homeCollectionsPeriod, homeMonthLabel} from "../src/lib/palmstead/home-reporting-period.ts";

test("the same Accra reporting month survives foreign browser timezone and rollover", () => {
  const url = new URL("../src/lib/palmstead/home-reporting-period.ts", import.meta.url).href;
  const r = spawnSync(process.execPath, [
    "--input-type=module", "-e", `import {homeAccraMonth} from ${JSON.stringify(url)}; const d=new Date("2026-12-01T00:05:00Z"); console.log(d.getMonth(),homeAccraMonth(d));`,
  ], { env: {...process.env, TZ: "America/New_York"} , encoding:"utf8" });
  assert.equal(r.status,0);
  assert.equal(r.stdout.trim(),"10 2026-12");
  assert.equal(homeAccraMonth(new Date("2026-11-30T23:59:59Z")),"2026-11");
  assert.equal(homeAccraMonth(new Date("2026-12-01T00:00:00Z")),"2026-12");
});

test("the collection value travels with its Ghana reporting month", () => {
  const records=[{payment_date:"2026-10-20",amount:"80.00"},{payment_date:"2026-11-01",amount:"100.01"}];
  const old = homeCollectionTrend("2026-11",records);
  const fresh = homeCollectionTrend("2026-12",records);
  assert.equal(old.at(-1).month,"2026-11");
  assert.deepEqual(fresh.slice(-3),[{month:"2026-10",collected:80},{month:"2026-11",collected:100.01},{month:"2026-12",collected:0}]);
  assert.match(homeMonthLabel(fresh.at(-1).month),/December/);
  assert.equal(homeCollectionsPeriod("2028-02").through,"2028-02-29");
});

const sym = Symbol.for("palmstead-home-report-fixture");
const binding = "globalThis[Symbol.for('palmstead-home-report-fixture')]";
const moduleFor=s=>({url:"data:text/javascript,"+encodeURIComponent(s),shortCircuit:true});
const resolvers=registerHooks({resolve(name, ctx, next){
  if(ctx.parentURL?.endsWith("/use-manager-overview.ts")){
    if(name==="react") return moduleFor(`export const useState=()=>[${binding}.period,()=>{}];export const useEffect=()=>{};`);
    if(name==="@tanstack/react-query") return moduleFor("export const useQuery = options => options;");
    if(name==="@/lib/supabase.client") return moduleFor(`export const requireSupabase=()=>${binding}.sb;`);
    if(name==="@/stores/auth/auth-store") return moduleFor(`export const useAuthStore=select=>select({profile:${binding}.actor});`);
  }
  if (name.startsWith("@/")) {
    return next(new URL(`../src/${name.slice(2)}.ts`, import.meta.url).href, ctx);
  }
  try{return next(name,ctx);}catch(e){
    if(e.code==="ERR_MODULE_NOT_FOUND"&&name.startsWith(".")&&ctx.parentURL?.endsWith(".ts"))return next(name+".ts",ctx);
    throw e;
  }
}});
const {useOverviewCollections}=await import("../src/lib/palmstead/use-manager-overview.ts");
const {invalidatePaymentEvidence}=await import("../src/webnext/features/payments/lib/invalidatePaymentViews.ts");
function fixture(t,count,role="agent"){
  const called=[];
  const cb=(k,v)=>{called.push([k,v]);return b;};
  const b={select:(f,o)=>cb("select",o),eq:cb,gte:cb,lte:cb,abortSignal:async token=>{
    token.throwIfAborted();
    return {count,data:count===0?[]:Array(Math.min(count,1000)).fill({payment_date:"2026-12-28",amount:"0.01"}),error:null};
  }};
  globalThis[sym]={period:"2026-12",actor:{key:"fixture-a",role},sb:{from:table=>cb("table",table)}};
  t.after(()=>delete globalThis[sym]);return called;
}
test("a capped provider response withholds figures rather than summing a believable partial total",async t=>{
  const called=fixture(t,1001);
  const result=useOverviewCollections();
  await assert.rejects(result.queryFn({signal:new AbortController().signal}),/could not verify all rows/);
  assert.deepEqual(result.queryKey,["homeOverview","fixture-a",false,"collections","2026-12"]);
  assert.ok(called.some(x=>x[0]==="agent_key"&&x[1]==="fixture-a"));
  assert.ok(called.some(x=>x[0]==="payment_date"&&x[1]==="2026-12-31"));
});
test("a verified empty company scope returns zero as zero, not unavailable",async t=>{
  const called=fixture(t,0,"manager");
  const result=useOverviewCollections();
  const { current, trend } = await result.queryFn({signal:new AbortController().signal});
  assert.equal(current, 0);
  assert.deepEqual(trend.at(-1), {month:"2026-12",collected:0});
  assert.ok(!called.some(x=>x[0]==="agent_key"));
});
test("confirmed payment refreshes the current Home cash and pipeline reads but not complaints",async t=>{
  const qc=new QueryClient({defaultOptions:{queries:{staleTime:60000,retry:false}}});
  const history=[];
  const observers=[
    ["homeOverview","fixture-a",false,"collections","2026-12"],
    ["homeOverview","fixture-a",false,"leads"],
    ["homeOverview","fixture-a",false,"complaints"],
  ].map(queryKey=>{
    qc.setQueryData(queryKey,0);
    return new QueryObserver(qc,{queryKey,queryFn:async()=>{history.push(queryKey[3]);return 1;}}).subscribe(()=>{});
  });
  t.after(()=>{observers.forEach(stop=>stop());qc.clear();});
  await invalidatePaymentEvidence(qc);
  assert.deepEqual(history.sort(),["collections","leads"]);
});
test.after(()=>resolvers.deregister());
