const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

const path = "src/app/(main)/dashboard/finance/_components/";
const code = file => ts.transpile(readFileSync(file,"utf8"), {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
});
const panel = code(path+"payroll-panel.tsx");
const hooks = code(path+"use-finance-payroll.ts");
const helper = code("src/lib/finance/payroll-month.ts");
const tag = (type,props) => ({...props,type});
const walk = x => Array.isArray(x) ? x.flatMap(walk) : x && typeof x === "object" ? [x,...walk(x.children)] : [];
const label = x => Array.isArray(x.children) ? x.children.join("") : x.children;

function setup(iso,{role="manager",configured=true,runs=[],zone="Africa/Accra"}={}) {
  let clock = Date.parse(iso), index = 0, pending = false;
  const states = [], refs = [], exports = {}, dates = {}, hookExports = {}, calls = [], jobs = [];
  const local = (date,part) => Number(new Intl.DateTimeFormat("en-US",{timeZone:zone,[part]:"numeric"}).format(date));
  const FakeDate = class extends Date {
    constructor(...args) { super(...(args.length ? args : [clock])); }
    static now() { return clock; }
    getFullYear() { return local(this,"year"); }
    getMonth() { return local(this,"month")-1; }
  };
  runInNewContext(helper,{exports:dates,Date:FakeDate});
  runInNewContext(hooks,{exports:hookExports,require(id) {
    if(id==="@tanstack/react-query") return {useQueryClient:()=>({invalidateQueries:async()=>{}}),useMutation:options=>options};
    if(id.endsWith("supabase.client")) return {requireSupabase:()=>({rpc:async(name,args)=>{
      calls.push({name,args:JSON.parse(JSON.stringify(args))}); return {data:"fixture-draft",error:null};
    }})};
    return new Proxy({}, {get:(_,k)=>k});
  }});
  const realGenerate = hookExports.useGeneratePayrollRun();
  const fakeHooks = {
    usePayrollStaff:()=>({data:[{id:"fictional",active:true,name:"Fictional payee"}]}),
    usePayrollConfiguredStaffIds:()=>({data:new Set(configured?["fictional"]:[])}),
    usePayrollRuns:()=>({data:runs}),
    useSetPayrollStaffActive:()=>({}),
    useSignOffPayrollRun:()=>({}),
    useGeneratePayrollRun:()=>({isPending:pending,mutate(period,{onSettled}){
      pending=true;
      jobs.push(realGenerate.mutationFn(period).then(async value=>{
        await realGenerate.onSuccess(value,period);
        pending=false;onSettled();
      }));
    }}),
  };
  runInNewContext(panel,{exports,Date:FakeDate,require(id){
    if(id==="react") return {
      useState(initial){const i=index++;if(!(i in states))states[i]=typeof initial==="function"?initial():initial;return [states[i],v=>{states[i]=typeof v==="function"?v(states[i]):v;}];},
      useRef(value){return refs[index++]??={current:value};}
    };
    if(id==="react/jsx-runtime")return {jsx:tag,jsxs:tag};
    if(id.endsWith("auth-store"))return {useAuthStore:fn=>fn({profile:{role,key:"fictional",active:true}})};
    if(id.endsWith("payroll-month"))return dates;
    if(id==="./use-finance-payroll")return fakeHooks;
    return new Proxy({}, {get:(_,k)=>k});
  }});
  const tree=()=>{index=0;return walk(exports.PayrollPanel());};
  const input=()=>tree().find(x=>x.id==="payroll-period");
  const button=caption=>tree().find(x=>x.type==="Button"&&label(x)===caption);
  return {input,button,advance:iso=>clock=Date.parse(iso),choose:value=>input().onChange({target:{value}}),
    calls,finish:()=>Promise.all(jobs)};
}

for(const zone of ["Africa/Accra","Pacific/Auckland","America/New_York"]) {
  test("Ghana month default and RPC match in "+zone,async()=>{
    for(const [iso,month] of [["2026-12-31T23:55:00Z","2026-12"],["2027-01-01T00:05:00Z","2027-01"]]){
      const f=setup(iso,{zone});assert.equal(f.input().value,month);
      f.button("Generate").onClick();await f.finish();
      assert.deepEqual(f.calls,[{name:"generate_payroll_run",args:{p_period:month}}]);
    }
  });
}
test("sleeping tab after Ghana midnight requires explicit choice and then Generate",async()=>{
  for(const [choice,month] of [["Keep December 2026","2026-12"],["Use January 2027","2027-01"]]){
    const f=setup("2026-12-31T23:55:00Z"); assert.equal(f.input().value,"2026-12"); f.advance("2027-01-01T00:05:00Z");
    f.button("Generate").onClick();assert.equal(f.calls.length,0);
    assert.equal(f.button("Generate").disabled,true);
    f.button("Cancel").onClick();assert.equal(f.calls.length,0);
    f.button("Generate").onClick(); f.button(choice).onClick();assert.equal(f.calls.length,0);
    assert.equal(f.input().value,month);f.button("Generate").onClick();await f.finish();
    assert.deepEqual(f.calls,[{name:"generate_payroll_run",args:{p_period:month}}]);
  }
});
test("explicit history remains selected across rollover, duplicate taps submit once",async()=>{
  const f=setup("2026-12-31T23:55:00Z");
  f.choose("2026-10");f.advance("2027-01-01T00:05:00Z");
  const generate=f.button("Generate").onClick;generate();generate();await f.finish();
  assert.deepEqual(f.calls,[{name:"generate_payroll_run",args:{p_period:"2026-10"}}]);
});
test("blank period, signed-off run, missing salary setup, and Staff are blocked",()=>{
  const f=setup("2027-01-01T00:05:00Z");f.choose("");
  assert.equal(f.button("Generate").disabled,true);f.button("Generate").onClick();assert.equal(f.calls.length,0);
  const locked=setup("2027-01-01T00:05:00Z",{runs:[{id:"fixture",period:"2027-01",status:"signed_off"}]});
  assert.equal(locked.button("Regenerate (draft)").disabled,true);locked.button("Regenerate (draft)").onClick();assert.equal(locked.calls.length,0);
  const missing=setup("2027-01-01T00:05:00Z",{configured:false});
  assert.equal(missing.button("Generate").disabled,true);missing.button("Generate").onClick();assert.equal(missing.calls.length,0);
  const staff=setup("2027-01-01T00:05:00Z",{role:"agent"});assert.equal(staff.input(),undefined);assert.equal(staff.button("Generate"),undefined);
});
