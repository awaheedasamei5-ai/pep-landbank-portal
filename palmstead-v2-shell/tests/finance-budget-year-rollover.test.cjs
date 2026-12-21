const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {test}=require("node:test");
const {runInNewContext}=require("node:vm");
const ts=require("typescript");

const panel="src/app/(main)/dashboard/finance/_components/budgets-panel.tsx";
function code(path) {
  return ts.transpile(readFileSync(path,"utf8"),{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022});
}
const component=code(panel);
const months={};
runInNewContext(code("src/lib/finance/budget-months.ts"),{exports:months});
const actuals={};
runInNewContext(code(panel.replace("budgets-panel.tsx","finance-monthly-actuals.ts")),{exports:actuals});
const tag=(type,props)=>({...props,type});
const walk=x=>Array.isArray(x)?x.flatMap(walk):x&&typeof x==="object"?[x,...walk(x.children)]:[];
function setup(start,{role="manager",failSave=false}={}) {
  let utc=Date.parse(start), shown=new Date(utc).toISOString().slice(0,10), index, deps, cleanup;
  const states=[],refs=[],exports={},yearHelper={},calls=[],pending=[];
  const FakeDate=class extends Date {
    constructor(...args){super(...(args.length?args:[utc]));}
    static now(){return utc;}
  };
  runInNewContext(code("src/lib/finance/budget-year.ts"),{exports:yearHelper,Date:FakeDate});
  const data={budgets:[],departments:[{id:"test-operations",active:true,name:"Example Operations"}],
    commitments:{},expenses:{},roles:[],monthsByBudget:{},actualsByBudget:{},integrityByBudget:{},userId:"fake"};
  runInNewContext(component,{
    exports,Date:FakeDate,
    require(id){
      if(id==="react")return {useState(initial){
        const i=index++;
        if(!(i in states))states[i]=typeof initial==="function"?initial():initial;
        return [states[i],value=>{states[i]=typeof value==="function"?value(states[i]):value;}];
      },
      useRef(initial){return refs[index++] ??= {current:initial};},
      useLayoutEffect(effect,nextDeps){
        if(deps?.length===nextDeps.length && deps.every((v,i)=>Object.is(v,nextDeps[i])))return;
        cleanup?.();deps=nextDeps;cleanup=effect();
      }};
      if(id==="react/jsx-runtime")return {jsx:tag,jsxs:tag};
      if(id==="@tanstack/react-query")return {
        useQuery:()=>({data,isError:false}),
        useQueryClient:()=>({invalidateQueries:async()=>{}}),
        useMutation:options=>({mutate:action=>{pending.push(options.mutationFn(action).then(options.onSuccess,options.onError));}}),
      };
      if(id.endsWith("auth-store"))return {useAuthStore:f=>f({profile:{active:true,role,key:"fake"}})};
      if(id.endsWith("supabase.client"))return {requireSupabase:()=>({rpc:async(name,args)=>{calls.push({name,args:JSON.parse(JSON.stringify(args))});return {error:failSave?{message:"Example save failure"}:null};}})};
      if(id.endsWith("useGhanaAttendanceDay"))return {useGhanaAttendanceDay:()=>shown};
      if(id.endsWith("/budget-year"))return yearHelper;
      if(id.endsWith("/budget-months"))return months;
      if(id.endsWith("/finance-monthly-actuals"))return actuals;
      return new Proxy({}, {get:(_,k)=>k});
    },
  });
  const tree=()=>{ index=0;return walk(exports.BudgetsPanel()); };
  const get=id=>tree().find(x=>x.id===id);
  const button=label=>tree().find(x=>x.type==="Button"&&(Array.isArray(x.children)?x.children.join(""):x.children)===label);
  const set=(id,value)=>get(id).onChange({target:{value}});
  const submit=()=>tree().find(x=>x.type==="form").onSubmit({preventDefault(){}});
  const draft=()=>{
    set("budget-department","test-operations");
    set("budget-category","Example transport");
    set("budget-amount","120");
    set("budget-reason","Fictional year-end exercise");
    button("Set monthly plan · required").onClick();
    button("Spread evenly").onClick();
    set("create-budget-month-0","11");
    set("create-budget-month-1","9");
  };
  return {get,button,set,submit,draft,calls,finish:()=>Promise.all(pending),advance(iso,{show=true}={}){
    utc=Date.parse(iso);if(show)shown=new Date(utc).toISOString().slice(0,10);
  }};
}

test("empty drafts follow Ghana's midnight rather than the local device year",()=>{
  const f=setup("2026-12-31T11:30:00Z"); // already Jan 1 in Kiritimati
  assert.equal(f.get("budget-year").value,"2026");
  f.advance("2027-01-01T00:30:00Z"); // still Dec 31 in Los Angeles
  assert.equal(f.get("budget-year").value,"2027");
});
test("a deliberate prior or future year goes to the existing RPC unchanged",async()=>{
  for(const value of ["2025","2028"]){
    const f=setup("2026-12-31T23:58:00Z");f.draft();
    f.set("budget-year",value);
    f.advance("2027-01-01T00:01:00Z");
    f.submit();await f.finish();
    assert.equal(f.calls[0].name,"finance_create_distributed_budget");
    assert.equal(f.calls[0].args.p_fiscal_year,Number(value));
    assert.equal(f.get("budget-year").value,"2027");
  }
});
test("a filled draft crossing midnight forces a choice, even before the screen clock wakes",async()=>{
  for(const [choice,year] of [["Keep 2026",2026],["Use 2027",2027]]){
    const f=setup("2026-12-31T23:58:00Z");f.draft();
    f.advance("2027-01-01T00:00:01Z",{show:false});
    assert.equal(f.get("budget-year").value,"2026");
    f.submit();
    assert.equal(f.calls.length,0);
    assert.equal(f.button("Create draft budget").disabled,true);
    f.button(choice).onClick();
    assert.equal(f.calls.length,0);
    assert.equal(f.get("budget-category").value,"Example transport");
    assert.equal(f.get("create-budget-month-0").value,"11");
    f.submit();await f.finish();
    assert.deepEqual(f.calls,[{name:"finance_create_distributed_budget",args:{
      p_department_id:"test-operations",p_fiscal_year:year,p_category:"Example transport",
      p_amount:120,p_reason:"Fictional year-end exercise",p_monthly_amounts:[11,9,10,10,10,10,10,10,10,10,10,10],
    }}]);
  }
});
test("clearing the year or picking a date outside the allowed range never saves a draft",()=>{
  const f=setup("2026-12-31T12:00:00Z");f.draft();
  for(const value of ["","2019","2101"]){ f.set("budget-year",value);f.submit(); }
  assert.equal(f.calls.length,0);
});
test("the first real entry after midnight uses the new Ghana year even in a sleeping tab",async()=>{
  const f=setup("2026-12-31T23:58:00Z");
  f.advance("2027-01-01T00:01:00Z",{show:false});
  f.draft();assert.equal(f.get("budget-year").value,"2027");
  f.submit();await f.finish();
  assert.equal(f.calls[0].args.p_fiscal_year,2027);
});

test("failed saves preserve the chosen year and all monthly entries; staff do not get the create form",async()=>{
 const f=setup("2027-01-01T08:00:00Z",{failSave:true});
 f.draft();f.set("budget-year","2026");f.submit();await f.finish();
 assert.equal(f.calls[0].args.p_fiscal_year,2026);
 assert.equal(f.get("budget-year").value,"2026");
 assert.equal(f.get("create-budget-month-1").value,"9");
 const staff=setup("2027-01-01T08:00:00Z",{role:"agent"});
 assert.equal(staff.get("budget-year"),undefined);
 assert.equal(staff.button("Create draft budget"),undefined);
});
