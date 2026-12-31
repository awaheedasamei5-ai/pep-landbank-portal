const assert=require("node:assert/strict");
const {test}=require("node:test");
const {readFileSync}=require("node:fs");
const {runInNewContext}=require("node:vm");
const ts=require("typescript");
const source=ts.transpile(readFileSync("src/app/(main)/dashboard/finance/_components/monthly-plan-enrollment.ts","utf8"),{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022});
const clone=x=>JSON.parse(JSON.stringify(x));
const lead={id:"lead-a",name:"Fictional client",contact:"0200000001",agent_key:"staff",payment_plan:"6 Months",grand_total:40000,net_total:40000,deposit_target:12000,amt_paid:12000,balance:28000};
function fixture(schedules=[],{errorTable,wrongLead=false,anchor="2026-12-31"}={}){
  const calls=[],exports={};
  const facts={leads:[{...lead,id:wrongLead?"other":lead.id,deleted_at:null}],payments:anchor?[{lead_id:lead.id,id:1,status:"approved",payment_date:anchor},{lead_id:lead.id,id:2,status:"approved",payment_date:"2027-01-01"},{lead_id:lead.id,id:3,status:"pending",payment_date:"2026-01-01"}]:[],finance_monthly_payment_schedules:schedules};
  const db={from(table){
    let rows=[...facts[table]],orders=[],limit=Infinity;
    const b={select(fields){calls.push([table,"select",fields]);return b;},eq(k,v){calls.push([table,"eq",k,v]);rows=rows.filter(r=>r[k]===v);return b;},is(k,v){rows=rows.filter(r=>r[k]===v);return b;},in(k,v){rows=rows.filter(r=>v.includes(r[k]));return b;},order(k,{ascending}){orders.push([k,ascending]);return b;},limit(n){limit=n;return b;},abortSignal(){return b;},async maybeSingle(){if(errorTable===table)return {error:new Error("fixture unavailable")};rows.sort((a,b)=>{for(const [k,asc] of orders){if(a[k]!==b[k])return (a[k]<b[k]?-1:1)*(asc?1:-1);}return 0;});rows=rows.slice(0,limit);return rows.length>1?{error:new Error("nonunique")}:{error:null,data:rows[0]??null};}};return b;
  }};
  runInNewContext(source,{exports,require:()=>({requireSupabase:()=>db}),Error});
  return {api:exports,calls};
}
const schedule=(id,status,created_at="2026-12-31")=>({id,lead_id:lead.id,status,created_at});
test("exact enrollment finds a historical active or paused record outside the recent 300",async()=>{
 for(const status of ["active","paused"]){
  const f=fixture([schedule("old",status,"2026-01-01"),...Array.from({length:300},(_,i)=>({...schedule("new"+i,"active"),lead_id:"other"+i}))]);
  const r=await f.api.loadEnrollmentReview(lead.id);
  assert.equal(r.schedule.id,"old");assert.match(f.api.enrollmentBlock(r),/already has/);
  assert.equal(r.anchor,"2026-12-31");
  assert.ok(f.calls.filter(x=>x[0]==="finance_monthly_payment_schedules"&&x[1]==="eq").every(x=>x[3]===lead.id));
 }
});
test("current review-required schedule wins over older superseded history",async()=>{
 const f=fixture([schedule("current","review_required"),schedule("older","superseded","2026-01-01")]);
 const r=await f.api.loadEnrollmentReview(lead.id);assert.equal(r.schedule.id,"current");assert.equal(f.api.enrollmentBlock(r),null);
});
test("completed/superseded history retains manual review, no approved payment blocks, errors fail closed",async()=>{
 for(const status of ["completed","superseded"]){const f=fixture([schedule("old",status)]);assert.match(f.api.enrollmentBlock(await f.api.loadEnrollmentReview(lead.id)),/earlier schedule/);}
 const f=fixture([],{anchor:null});assert.match(f.api.enrollmentBlock(await f.api.loadEnrollmentReview(lead.id)),/approved first payment/);
 for(const table of ["leads","payments","finance_monthly_payment_schedules"])await assert.rejects(fixture([],{errorTable:table}).api.loadEnrollmentReview(lead.id),/unavailable/);
 await assert.rejects(fixture([],{wrongLead:true}).api.loadEnrollmentReview(lead.id),/no longer available/);
});
test("attestation tracks exact actor, client, telephone, approved date, schedule and financial snapshot",async()=>{
 const f=fixture();const r=await f.api.loadEnrollmentReview(lead.id);const key=f.api.enrollmentReviewKey("manager-a",r);
 assert.equal(f.api.enrollmentBlock(r),null);
 assert.notEqual(f.api.enrollmentReviewKey("manager-b",r),key);
 for(const update of [{id:"other"},{contact:"0200000002"},{amt_paid:12000.01},{grand_total:40001},{deposit_target:12001},{name:"Other name"}]) {
  assert.notEqual(f.api.enrollmentReviewKey("manager-a",{...r,lead:{...r.lead,...update}}),key);
 }
 assert.notEqual(f.api.enrollmentReviewKey("manager-a",{...r,anchor:"2027-01-01"}),key);
 assert.notEqual(f.api.enrollmentReviewKey("manager-a",{...r,schedule:schedule("new","review_required")}),key);
});
