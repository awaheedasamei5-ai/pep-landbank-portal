import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { saveFreshReport } from "../src/webnext/shared/lib/saveFreshSalesReport.ts";

const ns=Symbol.for("palmstead.finance-report-month-cache");
const binding=`globalThis[Symbol.for(${JSON.stringify(Symbol.keyFor(ns))})]`;
const moduleFor=source=>({url:"data:text/javascript,"+encodeURIComponent(source),shortCircuit:true});
const hook=registerHooks({resolve(specifier,context,next){
  if(context.parentURL?.endsWith("/use-finance-reports.ts")){
    if(specifier==="@tanstack/react-query")return moduleFor("export const useQuery=(options)=>options;");
    if(specifier==="@/lib/supabase.client")return moduleFor(`export const requireSupabase=()=>${binding};`);
  }
  if(specifier.startsWith("@/webnext/"))return next(new URL("../src/"+specifier.slice(2)+".ts",import.meta.url).href,context);
  try{return next(specifier,context);}catch(error){
    if(error.code==="ERR_MODULE_NOT_FOUND"&&specifier.startsWith(".")&&context.parentURL?.endsWith(".ts"))return next(specifier+".ts",context);
    throw error;
  }
}});
const {financeReportKeys,usePaymentsReport,useExpensesReport,useCommissionReport,usePayrollReport}=
  await import("../src/app/(main)/dashboard/finance/_components/use-finance-reports.ts");
hook.deregister();

const full={start:"2026-01-01",end:"2026-12-31"};
const edit={start:"2026-01-08",end:"2026-12-31"};
const smaller={start:"2026-01-08",end:"2026-11-30"};

test("day-scoped transaction keys and actor scope stay distinct; only month reads reuse identity",()=>{
  for(const make of [financeReportKeys.payments,financeReportKeys.expenses]){
    assert.notDeepEqual(make(full),make(edit));
    assert.notDeepEqual(make(edit,"fictional-agent"),make(edit,"another-agent"));
    assert.notDeepEqual(make(edit,"fictional-agent"),make(edit));
  }
  for(const make of [financeReportKeys.commission,financeReportKeys.payroll]){
    assert.deepEqual(make(full),make(edit));
    assert.notDeepEqual(make(edit),make(smaller));
  }
  assert.deepEqual(financeReportKeys.commission(full),["report-commission",{startMonth:"2026-01",endMonth:"2026-12"}]);
  assert.deepEqual(financeReportKeys.payroll(full),["report-payroll",{startMonth:"2026-01",endMonth:"2026-12"}]);
});

function fixture(t){
  const calls=[];
  let commissionValue=120, payrollValue=400;
  function request(table,rows,month){
    const filters=[];
    const q={
      select(_cols,opts){assert.equal(opts.count,"exact");return q;},
      gte(k,v){filters.push([k,"gte",v]);rows=rows.filter(r=>r[k]>=v);return q;},
      lte(k,v){filters.push([k,"lte",v]);rows=rows.filter(r=>r[k]<=v);return q;},
      eq(k,v){filters.push([k,"eq",v]);rows=rows.filter(r=>r[k]===v);return q;},
      in(k,values){filters.push([k,"in",values]);rows=rows.filter(r=>values.includes(r[k]));return q;},
      order(){return q;},
      range(from,to){q.page={data:rows.slice(from,to+1),count:rows.length,error:null};calls.push({table,month,filters});return q;},
      async abortSignal(signal){assert.ok(!signal.aborted);return q.page;},
    };return q;
  }
  globalThis[ns]={
    rpc(name,args,opts){
      assert.equal(name,"get_commission_breakdown");assert.equal(opts.count,"exact");assert.equal(args.p_agent_key,null);
      const rows=args.p_month==="2026-12"?[{agent_key:"fixture-agent",agent_name:"Fiction only",personal:commissionValue,pool_share:0,total:commissionValue}]:[];
      return request(name,rows,args.p_month);
    },
    from(table){
      const rows={
        payroll_runs:[{id:"run-dec",period:"2026-12",status:"paid"}],
        payroll_run_lines:[{id:"line-dec",payroll_run_id:"run-dec",payroll_staff_id:"fictional-agent",staff_name:"Fiction only",component_type:"earning",amount:payrollValue}],
        payments:[{id:"payment",agent_key:"fictional-agent",client_name:"Fiction only",amount:1000.25,payment_date:"2026-01-05",status:"approved",payment_method:"Cash",leads:null}],
        expenses:[{id:"expense",logged_by:"fictional-agent",logged_by_name:"Fiction only",category:"Travel",amount:50.01,expense_date:"2026-01-05",status:"approved",payment_method:"Cash"}],
      };
      assert.ok(table in rows);return request(table,rows[table]);
    },
  };
  const qc=new QueryClient({defaultOptions:{queries:{staleTime:30000,retry:false}}});
  const stops=[];
  t.after(()=>{for(const stop of stops)stop();qc.clear();delete globalThis[ns];});
  const makers=[usePaymentsReport,useExpensesReport,useCommissionReport,usePayrollReport];
  const observers=makers.map(make=>new QueryObserver(qc,make(full,true)));
  for(const observer of observers)stops.push(observer.subscribe(()=>{}));
  const isReady=()=>observers.every(o=>o.getCurrentResult().isSuccess&&o.getCurrentResult().fetchStatus==="idle");
  async function ready(){
    for(let i=0;i<100&&!isReady();i++)await new Promise(r=>setImmediate(r));
    assert.ok(isReady());
  }
  const select=(range)=>observers.forEach((o,i)=>o.setOptions(makers[i](range,true)));
  const counts=(start)=>Object.fromEntries(["get_commission_breakdown","payroll_runs","payroll_run_lines","payments","expenses"].map(name=>[name,calls.slice(start).filter(c=>c.table===name).length]));
  return {qc,observers,calls,ready,select,counts,update(){commissionValue=121.25;payrollValue=401.50;}};
}

test("actual query options reuse monthly requests while exact days refetch; month boundary reads again",async t=>{
  const f=fixture(t);await f.ready();
  assert.deepEqual(f.counts(0),{get_commission_breakdown:12,payroll_runs:1,payroll_run_lines:1,payments:1,expenses:1});
  assert.deepEqual(f.calls.filter(x=>x.table==="get_commission_breakdown").map(x=>x.month),Array.from({length:12},(_,i)=>"2026-"+String(i+1).padStart(2,"0")));
  const initial=f.calls.length;f.select(edit);await f.ready();
  assert.deepEqual(f.counts(initial),{get_commission_breakdown:0,payroll_runs:0,payroll_run_lines:0,payments:1,expenses:1});
  assert.deepEqual(f.observers.slice(0,2).map(o=>o.getCurrentResult().data),[[],[]]);
  assert.equal(f.observers[2].getCurrentResult().data[0].total,120);
  assert.equal(f.observers[3].getCurrentResult().data[0].net,400);
  const changed=f.calls.length;f.select(smaller);await f.ready();
  assert.deepEqual(f.counts(changed),{get_commission_breakdown:11,payroll_runs:1,payroll_run_lines:0,payments:1,expenses:1});
  assert.deepEqual(f.observers[2].getCurrentResult().data,[]);
  assert.deepEqual(f.observers[3].getCurrentResult().data,[]);
});

test("prefix invalidation reaches canonical keys, old PDF is blocked even when selection is locked",async t=>{
  const f=fixture(t);await f.ready();f.select(edit);await f.ready();
  const keys=[financeReportKeys.commission(edit),financeReportKeys.payroll(edit)];
  const sources=()=>keys.map(key=>({displayed:f.qc.getQueryData(key),read:()=>f.qc.getQueryState(key)}));
  const before=f.calls.length;let saves=0;
  await assert.rejects(saveFreshReport({
    sources:sources(),
    build:async()=>{
      f.update();
      await Promise.all([f.qc.invalidateQueries({queryKey:["report-commission"]}),f.qc.invalidateQueries({queryKey:["report-payroll"]})]);
      return {};
    },
    save:()=>{saves++;},
  }),/changed while/);
  assert.equal(saves,0);
  assert.deepEqual(f.counts(before),{get_commission_breakdown:12,payroll_runs:1,payroll_run_lines:1,payments:0,expenses:0});
  await saveFreshReport({sources:sources(),build:async()=>({
    commission:f.qc.getQueryData(keys[0])[0].total,payroll:f.qc.getQueryData(keys[1])[0].net,
  }),save:(pdf)=>{saves++;assert.deepEqual(pdf,{commission:121.25,payroll:401.50});}});
  assert.equal(saves,1);
});
