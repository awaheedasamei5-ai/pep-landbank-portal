// Payroll rollover action regression. All records and RPCs are fictional, loopback-only.
// PALMSTEAD_EXPECT_STALE_BASELINE=1 reproduces the old missed event.
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const app = new URL(process.env.PALMSTEAD_REPORT_APP || "http://127.0.0.1:21770");
const api = new URL(process.env.PALMSTEAD_REPORT_API || "http://127.0.0.1:21771");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const {jsPDF}=require("jspdf");
const instant = new Date("2026-12-31T23:55:00Z");
const id = n => "ff101010-1234-4abc-8010-" + String(n).padStart(12,"0");
const actors = [{id:id(1),agent_key:"fixture-manager",name:"Fictional manager",role:"manager",active:true,email:"manager@example.test"},{id:id(2),agent_key:"fixture-staff",name:"Fictional staff",role:"agent",active:true,email:"staff@example.test"}];
const payments = [
  {id:id(10),agent_key:"fixture-staff",client_name:"Fictional buyer",amount:1000, status:"approved",payment_date:"2026-12-31",payment_method:"Cash",leads:null},
  {id:id(11),agent_key:"fixture-staff",client_name:"Fictional buyer",amount:500,status:"pending",payment_date:"2026-12-31",payment_method:"Cash",leads:null},
  {id:id(12),agent_key:"other-staff",client_name:"Other buyer",amount:200,status:"approved",payment_date:"2026-12-05",payment_method:"Cash",leads:null},
  {id:id(13),agent_key:"other-staff",client_name:"Outside period",amount:9999,status:"approved",payment_date:"2026-11-30",payment_method:"Cash",leads:null},
];
const expenses = [{id:id(20),category:"Fictional travel",amount:50,status:"approved",expense_date:"2026-12-31",payment_method:"Cash",logged_by:"fixture-staff",logged_by_name:"Fictional staff"}];
const runs = [{id:id(30),period:"2026-11",status:"signed_off"}];
const lines = runs.map((r,i)=>({id:id(40+i),payroll_run_id:r.id,payroll_staff_id:id(2),staff_name:"Fictional staff",component_type:"earning",amount:i===0?400:380}));
const payee={id:id(2),profile_key:"fixture-staff",name:"Fictional staff",role_title:"Fixture role",bank_name:"Fictional bank",bank_account_name:"Fixture only",bank_account_number:"0000000000",active:true};
const fakeLead={id:id(90),agent_key:"fixture-staff",name:"Fictional buyer",contact:"0200000000",client_no:"FIXTURE",plot_type:"Full Plot",grand_total:40000,amt_paid:0,deleted_at:null};
const facts = {payments,expenses,payroll_runs:runs,payroll_run_lines:lines,payroll_staff:[payee],payroll_salary_components:[{payroll_staff_id:payee.id}],leads:[fakeLead]};
const generated=id(80),savedPayment=id(81);
function select(s,key,expected) {
  return s.filter(r => r[key] === expected);
}
(async()=>{
 const browser = await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try {
 for (const timezoneId of ["Africa/Accra","Pacific/Auckland","America/New_York"]) {
   const actor=actors[0]; runs.splice(1);
   const manager = actor.role === "manager";
   const context = await browser.newContext({viewport:{width:390,height:880},timezoneId,reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
   const expires = Math.floor(+instant/1000)+3600;
   const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
   const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({actor,session})=>{
      localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
      localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{actor,session});
   const requests=[], unexpected=[], sockets=[], financeJoins=[];
   let financeSocket, financeJoinRef, financeBindings;
   let holdRuns = null, logoGate = null, logoRequested = null;
   const mutations=[];let savedRequest=null;
   await context.routeWebSocket(url=>url.origin === api.origin.replace("http:","ws:"), socket=>{
     sockets.push(socket.url());
     socket.onMessage(message=>{
       let frame;
       try { frame=JSON.parse(String(message)); } catch { return; }
       if(!Array.isArray(frame))return;
       const [join,ref,topic,event,payload]=frame;
       if(event==="phx_join"){
         const bindings=(payload?.config?.postgres_changes??[]).map((filter,index)=>({...filter,id:index+1}));
         if(topic==="realtime:finance-vaults-budgets-vendors-payroll"){
           financeJoins.push(topic); financeSocket=socket; financeJoinRef=join; financeBindings=bindings;
         }
         socket.send(JSON.stringify([join,ref,topic,"phx_reply",{status:"ok",response:{postgres_changes:bindings}}]));
       } else if(event==="heartbeat" || event==="phx_leave"){
         socket.send(JSON.stringify([join,ref,topic,"phx_reply",{status:"ok",response:{}}]));
       }
     });
   });
   await context.route("**/*",async route=>{
      const req=route.request(), url=new URL(req.url()), method=req.method();
      if(url.origin===app.origin){
        if(url.pathname==="/trulander-logo.png" && logoGate){logoRequested.resolve();await logoGate.promise;}
        return ["GET","HEAD"].includes(method)?route.continue():route.abort();
      }
      if(url.origin!==api.origin)return route.abort();
      const cors={"access-control-allow-origin":app.origin,"access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,PATCH,OPTIONS","access-control-expose-headers":"content-range"};
      if(method==="OPTIONS")return route.fulfill({status:204,headers:cors});
      const send=(json,status=200,headers={})=>route.fulfill({json,status,headers:{...cors,...headers}});
      const object=(req.headers().accept||"").includes("vnd.pgrst.object");
      const table=url.pathname.split("/").at(-1);
      const visible=rows=>object?send(rows[0]??null):send(rows,200,{"content-range":(rows.length?"0-"+(rows.length-1):"*")+"/"+rows.length});
      if(url.pathname==="/auth/v1/user")return send(session.user);
      if(table==="has_permission")return send(true);
      if(table==="finance_list_vault_balances" && method==="POST")return send([]);
      if(table==="profiles" && method==="PATCH")return route.fulfill({status:204,headers:cors});
      if(table==="profiles")return visible(url.searchParams.has("id")?[actor]:actors);
      if(table==="get_commission_breakdown" && method==="POST"){
        const month=req.postDataJSON().p_month;
        requests.push([table,month]);
        return visible(["2026-11","2026-12","2027-01"].includes(month)?[{agent_key:"fixture-staff",agent_name:"Fictional staff",personal:month==="2027-01"?80:120,pool_share:0,total:month==="2027-01"?80:120}]:[]);
      }
      if(method==="POST"&&table==="generate_payroll_run"){
        const body=req.postDataJSON();mutations.push([table,body]);
        runs.push({id:generated,period:body.p_period,status:"draft",generated_by:actor.name});
        lines.push({id:id(82),payroll_run_id:generated,payroll_staff_id:payee.id,staff_name:payee.name,component_name:"Fixture earnings",component_type:"earning",amount:500.25},
          {id:id(83),payroll_run_id:generated,payroll_staff_id:payee.id,staff_name:payee.name,component_name:"Fixture deduction",component_type:"deduction",amount:100.10});
        return send(generated);
      }
      if(method==="POST"&&table==="sign_off_payroll_run"){
        const body=req.postDataJSON();assert.deepEqual(body,{p_run_id:generated});mutations.push([table,body]);
        runs.find(r=>r.id===generated).status="signed_off";return send(null);
      }
      if(table==="downloads" && method==="POST")return send({},201); // fictional local audit only
      if(method!=="GET" && method!=="HEAD"){unexpected.push([method,table]);return send({message:"Fixture blocks writes"},405);}
      if(table==="app_config" && object)return send({quote_company_name:"Fictional company"});
      let rows=[...(facts[table]??[])];
      if (table==="payments" && url.searchParams.get("order")?.startsWith("created_at")) rows=rows.filter(r=>r.id===savedPayment); // empty ledger fixture, no customer rows
      for(const [key,val] of url.searchParams){
        if(val.startsWith("gte."))rows=rows.filter(r=>r[key]>=val.slice(4));
        if(val.startsWith("lte."))rows=rows.filter(r=>r[key]<=val.slice(4));
        if(val.startsWith("eq."))rows=select(rows,key,val.slice(3));
        if(val.startsWith("in.("))rows=rows.filter(r=>val.slice(4,-1).split(",").includes(String(r[key])));
      }
      requests.push([table,url.searchParams.toString()]);
      if(table==="payroll_runs"&&holdRuns)await holdRuns.promise;
      if(method==="HEAD")return route.fulfill({status:200,headers:{...cors,"content-range":(rows.length?"0-"+(rows.length-1):"*")+"/"+rows.length}});
      return visible(rows);
   });
   function event(table, record){
     const binding=financeBindings.find(item=>item.table===table);
     assert.ok(binding);
     financeSocket.send(JSON.stringify([financeJoinRef,null,"realtime:finance-vaults-budgets-vendors-payroll","postgres_changes",{
       ids:[binding.id],data:{schema:"public",table,commit_timestamp:instant.toISOString(),type:"UPDATE",errors:null,columns:[{name:"id",type:"uuid"}],record,old_record:{id:record.id}}
     }]));
   }
   function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
   const page=await context.newPage();
   await page.clock.setFixedTime(instant);


   await page.goto(new URL("/dashboard/finance?tab=payroll",app).toString(),{timeout:90000});
   await expect(page.getByRole("heading",{name:"Payroll",exact:true})).toBeVisible({timeout:60000});
   await expect(page.getByText("Fictional staff",{exact:true}).first()).toBeVisible();
   const period=page.locator("#payroll-period");
   await expect(period).toHaveValue("2026-12");
   await page.clock.setFixedTime(new Date("2027-01-01T00:05:00Z"));
   const gen=page.getByRole("button",{name:"Generate",exact:true});
   await expect(gen).toBeEnabled();
   await gen.click();
   await expect(page.getByRole("alert").filter({hasText:"Ghana’s month changed"})).toBeVisible();
   assert.equal(mutations.length,0);
   await page.getByRole("button",{name:"Cancel",exact:true}).click();
   await expect(gen).toBeEnabled(); assert.equal(mutations.length,0);
   await gen.click();
   const keep=timezoneId==="Africa/Accra";
   const expected=keep?"2026-12":"2027-01";
   await page.getByRole("button",{name:keep?"Keep December 2026":"Use January 2027",exact:true}).click();
   await expect(period).toHaveValue(expected);assert.equal(mutations.length,0);
   await gen.click();
   await expect(page.getByRole("row").filter({hasText:keep?"December 2026":"January 2027"}).getByText("draft",{exact:true})).toBeVisible({timeout:30000});
   assert.deepEqual(mutations,[["generate_payroll_run",{p_period:expected}]]);
   await period.fill("2026-11");
   await expect(page.getByRole("button",{name:"Regenerate (draft)",exact:true})).toBeDisabled();
   await period.fill("");
   await expect(gen).toBeDisabled();
   console.log("PASS 390px",timezoneId,"Ghana default, rollover confirmation, no premature RPC, exact selected draft, signed-off/blank blocked");
   await context.close();
 }
 } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
