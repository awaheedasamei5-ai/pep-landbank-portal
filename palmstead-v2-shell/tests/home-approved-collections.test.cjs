const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");
const { createClient } = require("@supabase/supabase-js");

function local(name, resolve = require) {
  const source = fs.readFileSync(path.join(__dirname, "..", "src/lib/palmstead", name + ".ts"), "utf8");
  const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
  const m={exports:{}};
  new Function("module","exports","require",js)(m,m.exports,resolve);
  return m.exports;
}
const period = local("home-reporting-period");
const { readHomeApprovedCollections } = local("home-approved-collections", key=>key==="./home-reporting-period"?period:require(key));
const signal = new AbortController().signal;
const fixturePayment=(date,amount,agent="staff-a",state="approved")=>({payment_date:date,amount,agent_key:agent,status:state});
function setup(rows,cap=1000,failAt=0) {
  const requests=[];
  const client=createClient("https://fixture.invalid","fixture",{auth:{persistSession:false,autoRefreshToken:false},global:{fetch:async(input)=>{
    const u=new URL(input);
    const p=u.searchParams;
    requests.push(p);
    assert.equal(u.pathname,"/rest/v1/payments");
    if (requests.length===failAt) return Response.json({message:"Fixture unavailable"},{status:400});
    const [start,end]=p.getAll("payment_date");
    const key=p.get("agent_key")?.slice(3);
    const selected=rows.filter(r=>r.status===p.get("status").slice(3)&&r.payment_date>=start.slice(4)&&r.payment_date<=end.slice(4)&&(!key||r.agent_key===key));
    const result=selected.slice(0,cap).map(({amount,payment_date})=>({amount,payment_date}));
    return Response.json(result,{headers:{"content-range":result.length?`0-${result.length-1}/${selected.length}`:`*/${selected.length}`}});
  }}});
  return {client,requests};
}

test("six-month response cap falls back to one complete current-month query, not partial history",async()=>{
  const {client,requests}=setup([...Array.from({length:1000},()=>fixturePayment("2026-09-02",7)),fixturePayment("2026-12-01","40.01"),fixturePayment("2026-12-31","-1.02"),fixturePayment("2026-12-05",9000,"staff-a","pending"),fixturePayment("2027-01-01",100)]);
  const result=await readHomeApprovedCollections(client,"2026-12","staff-a",false,signal);
  assert.deepEqual(result,{trend:null,current:38.99});
  assert.deepEqual(requests.map(p=>p.getAll("payment_date")),[["gte.2026-07-01","lte.2026-12-31"],["gte.2026-12-01","lte.2026-12-31"]]);
  assert.ok(requests.every(p=>p.get("agent_key")==="eq.staff-a"&&p.get("status")==="eq.approved"));
});

test("approved payments keep historical attribution when a fictional client moves to another owner",async()=>{
  const clientRecord={owner:"staff-a"};
  const payment=fixturePayment("2026-12-01",1000,clientRecord.owner);
  clientRecord.owner="staff-b";
  assert.equal(clientRecord.owner,"staff-b");
  const {client,requests}=setup([payment]);
  assert.equal((await readHomeApprovedCollections(client,"2026-12","staff-a",false,signal)).current,1000);
  assert.equal((await readHomeApprovedCollections(client,"2026-12","staff-b",false,signal)).current,0);
  const management=await readHomeApprovedCollections(client,"2026-12","manager",true,signal);
  assert.equal(management.current,1000);
  assert.equal(management.trend.length,6);
  assert.equal(requests.length,3);
  assert.equal(requests[2].has("agent_key"),false);
});

test("truncation and failed reads are not zeros, while a verified empty current month is zero",async()=>{
  const records=[fixturePayment("2026-10-01",100),fixturePayment("2026-10-01",200)];
  const zero=setup(records,1);
  assert.deepEqual(await readHomeApprovedCollections(zero.client,"2026-12","manager",true,signal),{trend:null,current:0});
  const capped=setup([fixturePayment("2026-12-01",100),fixturePayment("2026-12-05",200)],1);
  await assert.rejects(readHomeApprovedCollections(capped.client,"2026-12","manager",true,signal),/could not verify/);
  const failed=setup(records,1,1);
  await assert.rejects(readHomeApprovedCollections(failed.client,"2026-12","manager",true,signal),/could not verify/);
  assert.equal(failed.requests.length,1);
  const failedCurrent=setup(records,1,2);
  await assert.rejects(readHomeApprovedCollections(failedCurrent.client,"2026-12","manager",true,signal),/could not verify/);
  assert.equal(failedCurrent.requests.length,2);
});
