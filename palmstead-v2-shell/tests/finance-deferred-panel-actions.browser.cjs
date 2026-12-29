// Deferred Accounting action regression. All records, RPCs and documents are fictional, loopback-only.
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
const instant = new Date("2026-12-28T12:00:00Z");
const id = n => "ff101010-1234-4abc-8010-" + String(n).padStart(12,"0");
const actors = [{id:id(1),agent_key:"fixture-manager",name:"Fictional manager",role:"manager",active:true,email:"manager@example.test"},{id:id(2),agent_key:"fixture-staff",name:"Fictional staff",role:"agent",active:true,email:"staff@example.test"}];
const payments = [
  {id:id(10),agent_key:"fixture-staff",client_name:"Fictional buyer",amount:1000, status:"approved",payment_date:"2026-12-31",payment_method:"Cash",leads:null},
  {id:id(11),agent_key:"fixture-staff",client_name:"Fictional buyer",amount:500,status:"pending",payment_date:"2026-12-31",payment_method:"Cash",leads:null},
  {id:id(12),agent_key:"other-staff",client_name:"Other buyer",amount:200,status:"approved",payment_date:"2026-12-05",payment_method:"Cash",leads:null},
  {id:id(13),agent_key:"other-staff",client_name:"Outside period",amount:9999,status:"approved",payment_date:"2026-11-30",payment_method:"Cash",leads:null},
];
const expenses = [{id:id(20),category:"Fictional travel",amount:50,status:"approved",expense_date:"2026-12-31",payment_method:"Cash",logged_by:"fixture-staff",logged_by_name:"Fictional staff"}];
const runs = [{id:id(30),period:"2026-12",status:"signed_off"},{id:id(31),period:"2027-01",status:"draft"}];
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
 for (const actor of [actors[0]]) {
   const manager = actor.role === "manager";
   const context = await browser.newContext({viewport:{width:390,height:880},timezoneId:"Africa/Accra",reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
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
        const body=req.postDataJSON();assert.deepEqual(body,{p_period:"2026-11"});mutations.push([table,body]);
        runs.push({id:generated,period:body.p_period,status:"draft",generated_by:actor.name});
        lines.push({id:id(82),payroll_run_id:generated,payroll_staff_id:payee.id,staff_name:payee.name,component_name:"Fixture earnings",component_type:"earning",amount:500.25},
          {id:id(83),payroll_run_id:generated,payroll_staff_id:payee.id,staff_name:payee.name,component_name:"Fixture deduction",component_type:"deduction",amount:100.10});
        return send(generated);
      }
      if(method==="POST"&&table==="sign_off_payroll_run"){
        const body=req.postDataJSON();assert.deepEqual(body,{p_run_id:generated});mutations.push([table,body]);
        runs.find(r=>r.id===generated).status="signed_off";return send(null);
      }
      if(method==="POST"&&table==="finance_log_client_payment_v2"){
        const body=req.postDataJSON();assert.equal(body.p_lead_id,fakeLead.id);assert.equal(body.p_amount,123.45);mutations.push([table,body]);
        if(!savedRequest){
          savedRequest=body.p_request_id;
          payments.push({id:savedPayment,lead_id:fakeLead.id,agent_key:fakeLead.agent_key,client_name:fakeLead.name,amount:123.45,status:"pending",payment_date:body.p_payment_date,payment_method:body.p_method,logged_by:actor.id,reference_number:body.p_reference,receipt_proof_path:"fixture-only/proof.pdf",proof_review_status:"unreviewed",created_at:instant.toISOString(),leads:{name:fakeLead.name}});
          return send({message:"Fixture response unconfirmed"},400);
        }
        assert.equal(body.p_request_id,savedRequest);
        return send({payment_id:savedPayment,created:false,status:"pending",has_proof:true});
      }
      if(method==="POST"&&table==="finance_payment_correction_links"){assert.deepEqual(req.postDataJSON(),{p_payment_ids:[savedPayment]});return send([]);}
      if(method==="POST"&&table==="finance_allocation_correction_options"){assert.deepEqual(req.postDataJSON(),{p_lead_ids:[fakeLead.id]});return send([]);}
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

   const downloads=[];
   page.on("download",item=>downloads.push(item));
   await page.goto(new URL("/dashboard/finance?tab=payroll",app).toString(),{timeout:90000});
   await expect(page.getByRole("heading",{name:"Payroll",exact:true})).toBeVisible({timeout:45000});
   await expect(page.getByText("Fictional staff",{exact:true})).toBeVisible();
   await page.locator('input[type=month]').fill("2026-11");
   const generate=page.getByRole("button",{name:"Generate",exact:true});
   await expect(generate).toBeEnabled();
   await generate.click();
   const row=page.getByRole("row").filter({hasText:/Nov(ember)? 2026/});
   await expect(row.getByText("draft",{exact:true})).toBeVisible({timeout:30000});
   await row.getByRole("button",{name:"Sign off",exact:true}).click();
   await expect(row.getByText("signed off",{exact:true})).toBeVisible();
   await expect(page.getByRole("button",{name:"Regenerate (draft)",exact:true})).toBeDisabled();
   await row.getByRole("button",{name:"View breakdown",exact:true}).click();
   const breakdown=page.getByRole("dialog");
   await expect(breakdown.getByText("Net GHS 400.15",{exact:true})).toBeVisible({timeout:30000});
   async function pdf(button,pattern,filename){
     const next=page.waitForEvent("download");await button.click();const artifact=await next;
     assert.match(execFileSync("pdftotext",["-layout",await artifact.path(),"-"],{encoding:"utf8"}),pattern);
     assert.equal(artifact.suggestedFilename(),filename);
   }
   await pdf(breakdown.getByRole("button",{name:"Download bank transfer PDF"}),/TOTAL PAYABLE:\s*GHS 400\.15/,"Payroll_2026-11.pdf");
   await pdf(breakdown.getByRole("button",{name:"Payslip"}),/NET PAY\s+GHS 400\.15/,"Payslip_Fictional_staff_2026-11.pdf");
   await page.keyboard.press("Escape");
   await page.getByRole("radio",{name:"Client income",exact:true}).click();
   await expect(page.getByRole("heading",{name:"Payments ledger",exact:true})).toBeVisible();
   await expect(page.getByRole("button",{name:"Log payment",exact:true})).toBeEnabled();
   await page.getByRole("button",{name:"Log payment",exact:true}).click();
   const dialog=page.getByRole("dialog");
   await dialog.getByPlaceholder("Search client by name…").fill(fakeLead.name);
   await dialog.getByRole("option",{name:/Fictional buyer/}).click();
   await dialog.locator("#payment-amount").fill("123.45");
   await dialog.locator("#payment-reference").fill("FIXTURE-123");
   const proof=new jsPDF();proof.text(["FICTIONAL TEST ONLY — NOT A REAL RECEIPT","Successful payment completed","Client: Fictional buyer","Amount: GHS 123.45","Reference: FIXTURE-123"],10,10);
   await dialog.locator("#payment-client-proof").setInputFiles({name:"fictional-test-proof.pdf",mimeType:"application/pdf",buffer:Buffer.from(proof.output("arraybuffer"))});
   await expect(dialog.getByText(/Details found|Receipt details need|Receipt details conflict|Receipt needs manual review/)).toBeVisible({timeout:45000});
   const exception=dialog.locator("#payment-scan-exception");
   if(await exception.count())await exception.fill("Fictional fixture only; no actual transaction or real receipt.");
   await dialog.getByRole("button",{name:"Log pending payment",exact:true}).click();
   await expect(dialog.getByText("Payment submission not confirmed",{exact:true})).toBeVisible({timeout:30000});
   await dialog.getByRole("button",{name:"Retry same request",exact:true}).click();
   await expect(page.getByRole("heading",{name:"Client payment evidence"})).toBeVisible({timeout:30000});
   assert.equal(mutations.filter(([name])=>name==="finance_log_client_payment_v2").length,2);
   assert.equal(payments.filter(p=>p.id===savedPayment).length,1);
   await page.keyboard.press("Escape");
   await page.getByRole("tab",{name:"Commission",exact:true}).click();
   await expect(page.getByRole("heading",{name:"Commission",exact:true})).toBeVisible();
   const commission=page.getByRole("button",{name:"Download report",exact:true});
   await expect(commission).toBeEnabled({timeout:30000});
   const next=page.waitForEvent("download");await commission.click();const report=await next;
   assert.match(execFileSync("pdftotext",["-layout",await report.path(),"-"],{encoding:"utf8"}),/GHS 120\.00/);
   assert.deepEqual(unexpected,[]);
   assert.equal(financeJoins.length,1,"one finance realtime channel");
   console.log("PASS actual deferred panels: payroll generate and signoff, bank instruction/payslip export, same-ID pending-payment recovery, Commission PDF; fictional-only RPCs",JSON.stringify(mutations.map(([name])=>name)));
   await context.close();
 }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
