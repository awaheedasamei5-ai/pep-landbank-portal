import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { QueryClient, QueryObserver, onlineManager } from "@tanstack/react-query";

const resolution = registerHooks({
  resolve(specifier, context, next) {
    try { return next(specifier, context); } catch (error) {
      if (error.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && context.parentURL?.endsWith(".ts")) {
        return next(specifier + ".ts", context);
      }
      throw error;
    }
  },
});
const { visionPaymentReadOptions, selectVisionPaymentTotal, selectVisionPaymentDays, selectVisionPaymentTrend } =
  await import("../src/app/(main)/dashboard/default/_components/vision/vision-payment-read-model.ts");
const { invalidatePaymentEvidence } = await import("../src/webnext/features/payments/lib/invalidatePaymentViews.ts");
resolution.deregister();

const period = { from: "2026-12-01", to: "2026-12-27" };
const staff = { active:true, role:"agent", staffKey:"fixture-agent" };
const manager = { ...staff, role:"manager" };
function fixture() {
  const requests = [];
  let rows = [
    { id:"fixture-a", payment_date:"2026-12-01", amount:"1234.56", agent_key:"fixture-agent", status:"approved", voided_at:null },
    { id:"fixture-b", payment_date:"2026-12-15", amount:0.01, agent_key:"fixture-agent", status:"approved", voided_at:null },
    { id:"fixture-c", payment_date:"2026-12-15", amount:"3.00", agent_key:"other-agent", status:"approved", voided_at:null },
    { id:"fixture-d", payment_date:"2026-12-15", amount:99, agent_key:"fixture-agent", status:"pending", voided_at:null },
    { id:"fixture-e", payment_date:"2026-12-15", amount:99, agent_key:"fixture-agent", status:"approved", voided_at:"2026-12-16" },
  ];
  let gate, error = null;
  return { requests, update(id, patch) { rows=rows.map(r=>r.id===id?{...r,...patch}:r); }, hold() { let release; gate=new Promise(r=>release=r); return release; }, fail() { error=new Error("fixture network failure"); },
    getClient() { return { from(table) {
      assert.equal(table,"payments");
      const filters={}, orders=[];
      let start,end;
      const q={
        select(fields,options){assert.equal(fields,"id,payment_date,amount");assert.equal(options.count,"exact");return q;},
        eq(k,v){filters[k]=v;return q;},is(k,v){filters[k]=v;return q;},
        gte(k,v){filters.from=v;return q;},lte(k,v){filters.to=v;return q;},
        order(k){orders.push(k);return q;},range(s,e){start=s;end=e;return q;},
        async abortSignal(signal) {
          requests.push({filters:{...filters},orders:[...orders],start,end});
          if(gate)await gate;
          signal.throwIfAborted();
          const visible=rows.filter(r=>r.status===filters.status&&r.voided_at===filters.voided_at&&r.payment_date>=filters.from&&r.payment_date<=filters.to&&(!filters.agent_key||r.agent_key===filters.agent_key)).sort((a,b)=>a.payment_date.localeCompare(b.payment_date)||a.id.localeCompare(b.id));
          return error?{data:null,count:null,error}:{data:visible.slice(start,end+1).map(({id,payment_date,amount})=>({id,payment_date,amount})),count:visible.length,error:null};
        },
      };return q;
    }};} };
}
const tick = () => new Promise(r=>setTimeout(r,0));
test("two actual QueryObservers share one verified payment request and independently select metric and daily chart",async t=>{
  const db=fixture(), cache=new QueryClient({defaultOptions:{queries:{staleTime:30000,retry:false}}});
  t.after(()=>cache.clear());
  const release=db.hold();
  const options=visionPaymentReadOptions(staff,period,db.getClient);
  const metric=new QueryObserver(cache,{...options,select:selectVisionPaymentTotal});
  const chart=new QueryObserver(cache,{...options,select:selectVisionPaymentDays});
  const unsub=[metric.subscribe(()=>{}),chart.subscribe(()=>{})];t.after(()=>unsub.forEach(fn=>fn()));
  await tick();assert.equal(db.requests.length,1);
  release();await cache.fetchQuery(options);
  assert.equal(metric.getCurrentResult().data,1234.57);
  assert.equal(chart.getCurrentResult().data.length,27);
  assert.equal(chart.getCurrentResult().data[0].amount,1234.56);
  assert.equal(chart.getCurrentResult().data[14].amount,0.01);
  assert.equal(chart.getCurrentResult().data[1].amount,0);
  assert.equal(db.requests.length,1);
  assert.deepEqual(db.requests[0],{filters:{status:"approved",voided_at:null,from:period.from,to:period.to,agent_key:staff.staffKey},orders:["payment_date","id"],start:0,end:299});
  assert.deepEqual(Object.keys(cache.getQueryData(options.queryKey)).sort(),["daily","total","trend"]);
  db.update("fixture-b",{amount:"1.02"});
  await invalidatePaymentEvidence(cache);
  assert.equal(db.requests.length,2,"existing payment invalidation refreshes both selectors once");
  assert.equal(metric.getCurrentResult().data,1235.58);
  assert.equal(chart.getCurrentResult().data[14].amount,1.02);
  db.fail();
  await invalidatePaymentEvidence(cache);
  assert.equal(metric.getCurrentResult().isError,true);
  assert.equal(chart.getCurrentResult().isError,true);
});
test("exact date, actor, role and active scope remain isolated; rolling chart uses existing buckets",async t=>{
  const db=fixture(), cache=new QueryClient({defaultOptions:{queries:{staleTime:30000,retry:false}}});
  t.after(()=>cache.clear());
  const other={...staff,staffKey:"other-agent"};
  const keyOptions=[visionPaymentReadOptions(staff,period,db.getClient),visionPaymentReadOptions(manager,period,db.getClient),visionPaymentReadOptions(other,period,db.getClient),visionPaymentReadOptions(staff,{from:"2026-11-01",to:"2026-12-27"},db.getClient)];
  const values=await Promise.all(keyOptions.map(key=>cache.fetchQuery(key)));
  assert.deepEqual(values.map(v=>v.total),[1234.57,1237.57,3,1234.57]);
  assert.equal(db.requests.length,4);
  assert.equal(db.requests.find(r=>r.filters.agent_key===undefined).filters.status,"approved");
  assert.notDeepEqual(keyOptions[0].queryKey,visionPaymentReadOptions({...staff,active:false},period,db.getClient).queryKey);
  assert.equal(visionPaymentReadOptions({...staff,active:false},period,db.getClient).enabled,false);
  assert.equal(selectVisionPaymentTrend(values[3]).reduce((s,r)=>Math.round((s+r.amount)*100)/100,0),1234.57);
  assert.throws(()=>selectVisionPaymentDays(values[3]),/Monthly sales/);
});
test("paused reconnect never changes verification into fresh success; both views observe paused then fresh result",async t=>{
  const db=fixture(), cache=new QueryClient({defaultOptions:{queries:{staleTime:30000,retry:false}}});
  cache.mount();t.after(()=>{onlineManager.setOnline(true);cache.unmount();cache.clear()});
  const options=visionPaymentReadOptions(staff,period,db.getClient);
  await cache.fetchQuery(options);
  const metric=new QueryObserver(cache,{...options,select:selectVisionPaymentTotal});
  const chart=new QueryObserver(cache,{...options,select:selectVisionPaymentDays});
  const u=[metric.subscribe(()=>{}),chart.subscribe(()=>{})];t.after(()=>u.forEach(fn=>fn()));
  onlineManager.setOnline(false);
  db.update("fixture-b",{amount:"1.02"});
  const pending=cache.invalidateQueries({queryKey:["vision-home-payments-received"]});
  await tick();assert.equal(db.requests.length,1);
  assert.equal(metric.getCurrentResult().isPaused,true);assert.equal(chart.getCurrentResult().isPaused,true);
  onlineManager.setOnline(true);
  await pending;await tick();
  assert.equal(db.requests.length,2);
  assert.equal(metric.getCurrentResult().data,1235.58);
  assert.equal(chart.getCurrentResult().data[14].amount,1.02);
});
