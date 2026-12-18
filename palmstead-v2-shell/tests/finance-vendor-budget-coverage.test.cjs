const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const { createClient } = require('@supabase/supabase-js');
const dir = 'src/app/(main)/dashboard/finance/_components/';
const js = s => ts.transpile(s,{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX});
function load(file, deps={}) {
  const exports={};
  runInNewContext(js(readFileSync(file,'utf8')),{exports,require:id=>deps[id],Date,Intl});
  return exports;
}
const reader = load('src/webnext/shared/lib/scopedEngagementRead.ts');
const cents = load('src/lib/finance/budget-months.ts');
const routes = {
  "@/webnext/shared/lib/scopedEngagementRead":reader,
  "@/lib/finance/budget-months":cents,
};
const fixture = (db) => load(dir+'finance-vendor-budget-coverage.ts',{
  ...routes, "@/lib/supabase.client":{requireSupabase:()=>db},
});
const c=fixture(null), dep='department-a';
function bill(id, category, invoice_date='2026-12-31', amount='200.00') {
  return { id, invoice_number:id, vendor_name_snapshot:'Fixture Vendor', invoice_date, category, amount };
}
function budget(id, category, fiscal_year=2026, department_id=dep) {
  return { id, department_id, fiscal_year, category };
}
const plain=v=>JSON.parse(JSON.stringify(v));

test('vendor bills are disjoint: unclassified, classified without active budget, and verified match',()=>{
  const cases=[
    bill('missing-category','Fuel'),bill('matches','  fUeL '),bill('wrong-year','Fuel','2027-01-01'),
    bill('no-assignment','Fuel'),bill('locale-case','Énergie'),bill('indeterminate','Fuel'),
  ];
  const rows=c.coverageExceptions(cases,[
    {id:'missing-category',department_id:'printing-only'},
    {id:'matches',department_id:dep},
    {id:'wrong-year',department_id:dep},
    {id:'locale-case',department_id:dep},
    {id:'indeterminate',department_id:'ambiguous'},
  ],[
    budget('p','Printing',2026,'printing-only'),budget('f','fuel'),
    budget('q','Énergie?',2026,'ambiguous'),
  ]);
  assert.deepEqual(plain(rows.map(r=>[r.id,r.coverage,r.amountCents])),[
    ['missing-category','no-match',20000],['wrong-year','no-match',20000],
    ['no-assignment','unclassified',20000],['locale-case','unverified',20000],['indeterminate','unverified',20000],
  ]);
  assert.equal(c.activeCoverage([budget('u',' Énergie ')],dep,2026,'Énergie'),'matched');
  assert.equal(c.activeCoverage([budget('one','fuel'),budget('two','FUEL')],dep,2026,'Fuel'),'unverified');
  assert.equal(c.coverageYear('2026-02-30'),null);
  assert.throws(()=>c.coverageExceptions([bill('bad','Fuel','2026-12-31','16.001')],[],[]),/not be verified/);
});

function fake({ treasury=true, reviewer=true, viewer='finance-head', truncated=false, changeAuth=false }={}) {
  const events=[];
  let checks=0;
  const tables={
    finance_budgets:[budget('printing','Printing'),budget('draft-fuel','Fuel')],
    finance_vendor_bills:[bill('bill-f','Fuel'),bill('bill-p','Printing'),bill('bill-u','Fuel')],
    finance_vendor_budget_classifications:[
      {bill_id:'bill-f',department_id:dep},{bill_id:'bill-p',department_id:dep},
    ],
  };
  const client=createClient('http://127.0.0.1:21569','fictional',{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(url,init)=>{
    const u=new URL(url),t=u.pathname.split('/').at(-1);
    events.push({method:init.method,t,params:Object.fromEntries(u.searchParams),body:init.body?JSON.parse(init.body):null,signal:init.signal});
    if(t==='finance_can_view_treasury')return Response.json(treasury);
    if(t==='finance_can_review_request')return Response.json(reviewer);
    const records=tables[t];
    assert.ok(records,'only approved read endpoints');
    const all=t==='finance_budgets'&&u.searchParams.get('status')==='eq.active'?records.filter(r=>r.id!=='draft-fuel'):records;
    const total=all.length, offset=Number(u.searchParams.get('offset')??0);
    const page=truncated&&offset>0?[]:all.slice(offset,offset+1);
    return Response.json(page,{status:206,headers:{'Content-Range':`${offset}-${offset+page.length-1}/${total}`}});
  }}});
  const db={auth:{getUser:async()=>({data:{user:{id:changeAuth&&checks++>0?'switched':viewer}},error:null})},rpc:client.rpc.bind(client),from:client.from.bind(client)};
  return {events,api:fixture(db)};
}
test('verified report uses a read-only exact active-budget lookup and ignores draft budgets', async()=>{
  const {api,events}=fake();
  const signal=new AbortController().signal;
  const rows=await api.loadVendorBudgetCoverage('finance-head',signal);
  assert.deepEqual(plain(rows.map(r=>[r.id,r.coverage])),[['bill-f','no-match'],['bill-u','unclassified']]);
  for (const e of events) {
    if(e.t==='finance_can_review_request') assert.deepEqual(e.body,{p_department_id:null});
    if(e.t.startsWith('finance_can_')) continue;
    assert.equal(e.method,'GET');
    assert.equal(e.signal,signal);
    if(e.t==='finance_vendor_bills') assert.equal(e.params.status,'eq.approved');
    if(e.t==='finance_budgets') assert.equal(e.params.status,'eq.active');
  }
  const check=await api.checkProposedVendorCoverage('finance-head',dep,'2026-01-05','Fuel',signal);
  assert.equal(check,'no-match');
  const lookup=events.filter(e=>e.t==='finance_budgets').at(-1);
  assert.equal(lookup.params.department_id,'eq.'+dep);
  assert.equal(lookup.params.fiscal_year,'eq.2026');
});

test('authorization, session shifts, or data truncation fail closed rather than report no match',async()=>{
  for (const cfg of [{reviewer:false},{treasury:false},{viewer:'other-user'}]){
    const {api,events}=fake(cfg);
    await assert.rejects(api.loadVendorBudgetCoverage('finance-head',new AbortController().signal),/coverage cannot be verified/);
    assert.ok(!events.some(e=>e.method==='GET'));
  }
  await assert.rejects(fake({changeAuth:true}).api.loadVendorBudgetCoverage('finance-head',new AbortController().signal),/coverage cannot be verified/);
  await assert.rejects(fake({truncated:true}).api.loadVendorBudgetCoverage('finance-head',new AbortController().signal),/loaded completely/);
});

test('classification hint and budget PDF leave existing posting and scope untouched',()=>{
  const vendor=readFileSync(dir+'vendor-budget-classification.tsx','utf8');
  assert.match(vendor,/You can still record the assignment without changing the posting/);
  const mutation=vendor.slice(vendor.indexOf('const mutation'),vendor.indexOf('const department ='));
  assert.doesNotMatch(mutation,/coverage\./);
  assert.match(mutation,/finance_classify_vendor_bill/);
  const pdf=readFileSync(dir+'approval-documents.ts','utf8');
  assert.match(pdf,/bills without an active budget match are excluded/);
});
