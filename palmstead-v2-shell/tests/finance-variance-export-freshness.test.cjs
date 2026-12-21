const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const ts = require("typescript");

const path = "src/app/(main)/dashboard/finance/_components/budgets-panel.tsx";
const source = ts.transpile(readFileSync(path, "utf8"), {
  jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
});
const budgetYear = {};
runInNewContext(ts.transpile(readFileSync("src/lib/finance/budget-year.ts", "utf8"),
  { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }), { exports: budgetYear });
const actuals = {};
runInNewContext(ts.transpile(readFileSync(path.replace("budgets-panel.tsx", "finance-monthly-actuals.ts"), "utf8"),
  { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }), { exports: actuals });
const tag = (type, props) => ({ ...props, type });
const walk = (x) => Array.isArray(x) ? x.flatMap(walk) : x && typeof x === "object" ? [x, ...walk(x.children)] : [];
const data = (amount, revision = 1, userId = "qa") => ({
  budgets: [{ id: "b1", department_id: "d1", category: "Transport", status: "active", fiscal_year: 2026, revision, amount: 120 }],
  departments: [{ id: "d1", name: "Operations", active: true }],
  actualsByBudget: { b1: Array.from({ length: 12 }, (_, index) => ({
    month_number: index + 1, plan_amount: 10, staff_receipt_amount: 0, vendor_bill_amount: index === 0 ? amount : 0,
    staff_receipt_count:0, vendor_bill_count:index===0?1:0, unreconciled_staff_count:0, unreconciled_vendor_count:0,
  })) },
  userId, roles: [], commitments: {}, expenses: {}, integrityByBudget: {}, monthsByBudget: {},
});

function setup({ current = {}, fresh = data(37), online = true, holdRequest, failRequest,
  finalUserId, timeout } = {}) {
  let calls=0, displayRefetches=0, identityReads=0, index, cleanup, effects;
  let profile = { key:"qa", active:true, role:"manager" };
  const states=[],refs=[],saved=[],signals=[],exports={};
  const query={
    isSuccess:true,isPaused:false,isFetching:false,data:data(10),...current,
    async refetch() { displayRefetches++; },
  };
  const backend={
    auth:{async getUser(){
      identityReads++;
      return {data:{user:{id:identityReads===2 && finalUserId ? finalUserId : fresh.userId}}};
    }},
    from:source=>chain(source),
    rpc:source=>chain(source),
  };
  const chain=(name)=> new Proxy({}, {get:(_,key)=> key==="abortSignal" ? async (signal)=>{
    signals.push(signal);
    const rows = {
      finance_budgets: fresh.budgets,
      finance_departments: fresh.departments,
      finance_budget_monthly_actuals: fresh.actualsByBudget.b1.map(r=>({budget_id:"b1",...r})),
    }[name] ?? [];
    if(name==="finance_budget_monthly_actuals"){
      calls++;
      if(holdRequest) await holdRequest(signal,calls);
    }
    signal.throwIfAborted();
    if(name===failRequest) throw new Error("Test read failed");
    return {data:rows,count:rows.length,error:null};
  } : ()=> chain(name)});
  const react = {
    useState(initial) {
      const i = index++;
      if (!(i in states)) states[i] = initial;
      return [states[i], (value) => { states[i] = value; }];
    },
    useRef(initial) {
      const i = index++;
      return refs[i] ??= { current: initial };
    },
    useLayoutEffect(fn, deps) {
      if (effects?.every((value, i) => value === deps[i])) return;
      cleanup?.();
      effects = deps;
      cleanup = fn();
    },
  };
  runInNewContext(source, { exports, AbortController,
    setTimeout: timeout ? timeout.set : setTimeout, clearTimeout: timeout ? timeout.clear : clearTimeout,
    require(id) {
    if (id === "react") return react;
    if (id === "react/jsx-runtime") return { jsx: tag, jsxs: tag };
    if (id === "@tanstack/react-query") return {
      useQuery: () => query, useQueryClient: () => ({}), useMutation: () => ({}),
      onlineManager: { isOnline: () => online },
    };
    if (id.endsWith("/budget-year")) return budgetYear;
    if (id.endsWith("/useGhanaAttendanceDay")) return { useGhanaAttendanceDay: () => "2027-01-01" };
    if (id.includes("auth-store")) return { useAuthStore: (select) => select({ profile }) };
    if (id.endsWith("/supabase.client")) return { requireSupabase:()=>backend };
    if (id.endsWith("/budget-months")) return { amountToCents: () => null, monthlyBudgetTotal: () => 0,
      BUDGET_MONTHS: ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"] };
    if (id.endsWith("/finance-budget-completeness")) return {
      completeBudgetRows: ({data,count,error})=>{if(error||data.length!==count)throw Error("incomplete read");return data;},
      budgetCommitmentMap:()=>({}),budgetVerifiedExpenseMap:()=>({}),
    };
    if (id.endsWith("/finance-monthly-actuals")) return actuals;
    if (id.endsWith("/approval-documents")) return {
      buildFinanceBudgetVariancePdf: (input) => ({ save: (name) => saved.push({ input, name }) }),
    };
    return new Proxy({}, { get: (_, key) => key });
  }});
  const tree=()=>{index=0;return walk(exports.BudgetsPanel());};
  const button=(label="Download filtered PDF")=>tree().find(x=>x.type==="Button" && x.children===label);
  return { button, saved, signals, calls:()=>calls, displayRefetches:()=>displayRefetches, identityReads:()=>identityReads,
    changeProfile(){ profile={...profile,key:"other"};tree(); },
    selectPeriod(value){
      const select=tree().find(x=>x.type==="select" && walk(x.children).some(y=>y.type==="option" && y.props===undefined && y.value==="q2"));
      assert.ok(select,"Finance period control");
      select.onChange({target:{value}});
      tree();
    },
  };
}

test("export bypasses the screen cache, verifies the account twice, and saves fresh amounts", async () => {
  const f=setup();
  await f.button().onClick();
  assert.equal(f.calls(),1);
  assert.equal(f.displayRefetches(),0);
  assert.equal(f.identityReads(),2);
  assert.equal(f.saved[0].input.rows[0].months[0].vendor_bill_amount,37);
  assert.equal(f.saved[0].name,"Palmstead-budget-variance-all-year.pdf");
});

test("offline, fetching, paused or failed screens cannot start an export", async () => {
  for (const fixture of [{current:{isFetching:true}},{current:{isPaused:true}},{current:{isSuccess:false}},{online:false}]){
    const f=setup(fixture);
    await f.button().onClick();
    assert.equal(f.calls(),0);
    assert.equal(f.saved.length,0);
  }
});

test("failed reads, changed revisions, or changed identity do not save", async () => {
  for (const fixture of [
    {failRequest:"finance_budget_monthly_actuals"},{fresh:data(37,2)},{fresh:data(37,1,"other")},{finalUserId:"other"},
  ]){
    const f=setup(fixture);
    await f.button().onClick();
    assert.equal(f.calls(),1);
    assert.equal(f.saved.length,0);
    assert.equal(f.displayRefetches(),fixture.fresh?.budgets[0].revision===2?1:0);
  }
});

test("changing filters or accounts aborts all fresh reads; rapid repeated taps never duplicate an export",async()=>{
  for(const change of ["profile","period"]){
    let started,release;
    const seen=new Promise(r=>{started=r});
    const f=setup({holdRequest:signal=>new Promise(r=>{release=r;started(signal)})});
    const click=f.button().onClick;
    const pending=click();
    const signal=await seen;
    assert.equal(f.button("Verifying figures…").disabled,true);
    await click();
    if(change==="profile")f.changeProfile();else f.selectPeriod("q2");
    assert.equal(signal.aborted,true);
    release();
    await pending;
    assert.equal(f.calls(),1);
    assert.equal(f.saved.length,0);
  }
});

test("a deadline aborts the old request; a retry starts fresh and a late response cannot save",async()=>{
  let started, release, deadline;
  const seen=new Promise(r=>{started=r});
  const f=setup({
    holdRequest:(signal,n)=>n===1?new Promise(r=>{release=r;started(signal)}):undefined,
    timeout:{set(fn){deadline=fn;return 1},clear(){}},
  });
  const pending=f.button().onClick();
  const old=await seen;deadline();await pending;
  assert.equal(old.aborted,true);
  assert.equal(f.saved.length,0);
  await f.button().onClick();
  release();
  assert.equal(f.calls(),2);
  assert.equal(f.saved.length,1);
  assert.equal(f.saved[0].input.rows[0].months[0].vendor_bill_amount,37);
});

test("March and Q1 export Jan–Mar; Q2 keeps Apr–Jun instead of becoming cumulative", async()=>{
  for(const [period,start,end] of [["3",1,3],["q1",1,3],["q2",4,6]]){
    const fresh=data(37);
    for (let idx=0;idx<6;idx++){
      fresh.actualsByBudget.b1[idx].vendor_bill_amount=11*(idx+1);
      fresh.actualsByBudget.b1[idx].vendor_bill_count=1;
    }
    const f=setup({fresh});f.selectPeriod(period);await f.button().onClick();
    assert.equal(f.saved[0].input.monthStart,start);
    assert.equal(f.saved[0].input.monthEnd,end);
    assert.deepEqual(Array.from(f.saved[0].input.rows[0].months,m=>m.month_number),[start,start+1,end]);
    assert.equal(actuals.periodTotals(f.saved[0].input.rows[0].months).actual,start===1?66:165);
    if (process.env.VERIFY_SAMPLE_VARIANCE_PDF) {
      const { buildFinanceBudgetVariancePdf } = await import("../src/app/(main)/dashboard/finance/_components/approval-documents.ts");
      const pdf=buildFinanceBudgetVariancePdf(f.saved[0].input).output("arraybuffer");
      writeFileSync(resolve(process.env.VERIFY_SAMPLE_VARIANCE_PDF,"sample-"+period+".pdf"),Buffer.from(pdf));
    }
  }
});
