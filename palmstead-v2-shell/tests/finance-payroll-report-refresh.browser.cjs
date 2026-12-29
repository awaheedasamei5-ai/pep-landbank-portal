// Local fictional data only. Start Next on 127.0.0.1:21780, fake Supabase 21781.
// PALMSTEAD_EXPECT_STALE_BASELINE=1 reproduces the old missed event.
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const app = new URL(process.env.PALMSTEAD_REPORT_APP || "http://127.0.0.1:21780");
const api = new URL(process.env.PALMSTEAD_REPORT_API || "http://127.0.0.1:21781");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const baseline=process.env.PALMSTEAD_EXPECT_STALE_BASELINE==="1";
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
const facts = {payments,expenses,payroll_runs:runs,payroll_run_lines:lines};
function select(s,key,expected) {
  return s.filter(r => r[key] === expected);
}
(async()=>{
 const browser = await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try {
 for (const actor of actors) {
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
        return visible(["2026-12","2027-01"].includes(month)?[{agent_key:"fixture-staff",agent_name:"Fictional staff",personal:month==="2026-12"?120:80,pool_share:0,total:month==="2026-12"?120:80}]:[]);
      }
      if(table==="downloads" && method==="POST")return send({},201); // fictional local audit only
      if(method!=="GET" && method!=="HEAD"){unexpected.push([method,table]);return send({message:"Fixture blocks writes"},405);}
      if(table==="app_config" && object)return send({quote_company_name:"Fictional company"});
      let rows=[...(facts[table]??[])];
      if (table==="payments" && url.searchParams.get("order")?.startsWith("created_at")) rows=[]; // empty ledger fixture, no customer rows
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
   await page.goto(new URL("/dashboard/finance?tab=reports",app).toString(),{timeout:90000});
   await expect(page.getByRole("heading",{name:"Reports",exact:true})).toBeVisible({timeout:30000});
   await expect.poll(()=>financeJoins.length).toBeGreaterThan(0);
   const button=page.getByRole("button",{name:"Download PDF",exact:true});
   await expect(button).toBeEnabled({timeout:30000});
   await page.waitForTimeout(250);
   const initialJoins=financeJoins.length;
   const payrollReads=()=>requests.filter(([table])=>table==="payroll_runs"||table==="payroll_run_lines").length;
   const textOf=async item=>execFileSync("pdftotext",["-layout",await item.path(),"-"],{encoding:"utf8"});
   const holdPdf=async()=>{
     logoGate=deferred();logoRequested=deferred();
     await button.click();
     await Promise.race([logoRequested.promise,new Promise((_,reject)=>setTimeout(()=>reject(new Error("PDF logo read not started")),10000))]);
     await expect(page.getByRole("button",{name:"Preparing PDF…",exact:true})).toBeDisabled();
   };
   const releasePdf=()=>{logoGate.resolve();logoGate=null;};
   async function downloadAndCheck(pattern){
     const next=page.waitForEvent("download");
     await button.click();
     assert.match(await textOf(await next),pattern);
   }
   if(manager){
     await expect(page.getByText("GHS -400.00",{exact:true})).toBeVisible();
     await expect(page.getByText("GHS 630.00",{exact:true})).toBeVisible();
     if(!baseline){
       const beforeDateEdit=payrollReads();
       await page.locator('input[type=date]').nth(0).fill("2026-12-08");
       await expect(page.getByText("GHS 430.00",{exact:true})).toBeVisible();
       await expect(page.getByText("Net (mixed periods)",{exact:true})).toBeVisible();
       assert.equal(payrollReads(),beforeDateEdit,"same touched month reuses payroll source");
       await expect(button).toBeEnabled();
     }
     const before=payrollReads();
     await holdPdf();
     lines[0]={...lines[0],amount:450};
     holdRuns=deferred();
     event("payroll_run_lines",{id:lines[0].id});
     if(baseline){
       await page.waitForTimeout(700);
       assert.equal(payrollReads(),before,"baseline has no report refresh");
       const next=page.waitForEvent("download");releasePdf();
       assert.match(await textOf(await next),/TOTAL PAYROLL\s+GHS 400\.00/);
       console.log("BASELINE: delivered line event, no report refresh, old fictional PDF saved");
       holdRuns.resolve();holdRuns=null;
       lines[0]={...lines[0],amount:400};
       await context.close();
       continue;
     }
     await expect.poll(payrollReads).toBeGreaterThan(before);
     releasePdf();
     await expect(page.getByRole("alert").filter({hasText:"The report changed while the PDF was preparing"})).toBeVisible();
     assert.equal(downloads.length,0);
     holdRuns.resolve();holdRuns=null;
     await expect(page.getByText("GHS -450.00",{exact:true})).toBeVisible();
     await expect(page.getByText("GHS 380.00",{exact:true})).toBeVisible();
     const retrySummary=page.waitForEvent("download");await button.click();
     const summary=await retrySummary;
     const summaryText=await textOf(summary);
     assert.match(summaryText,/TOTAL PAYROLL\s+GHS 450\.00/);
     assert.match(summaryText,/NET AFTER REPORTED AMOUNTS\s+GHS 380\.00/);
     assert.match(summaryText,/not a day-only net/);
     assert.equal(summary.suggestedFilename(),"summary_report_2026-12-08_2026-12-31.pdf");
     const selection=page.getByRole("combobox").nth(0);
     await selection.click();
     await page.getByRole("option",{name:"Payroll",exact:true}).click();
     await expect(button).toBeEnabled();
     await expect(page.getByText("GHS 450.00 total net pay",{exact:false})).toBeVisible();
     const headerBefore=payrollReads(), savedBefore=downloads.length;
     await holdPdf();
     runs[0]={...runs[0],status:"paid"};
     lines[0]={...lines[0],amount:500};
     holdRuns=deferred();
     event("payroll_runs",{id:runs[0].id});
     await expect.poll(payrollReads).toBeGreaterThan(headerBefore);
     releasePdf();
     await expect(page.getByRole("alert").filter({hasText:"The report changed while the PDF was preparing"})).toBeVisible();
     assert.equal(downloads.length,savedBefore);
     holdRuns.resolve();holdRuns=null;
     await expect(page.getByText("GHS 500.00 total net pay",{exact:false})).toBeVisible();
     await downloadAndCheck(/TOTAL NET PAY\s+GHS 500\.00/);
     // An unrelated budget event must not invalidate this report.
     const controlBefore=payrollReads();
     await holdPdf();
     event("finance_budgets",{id:id(92)});
     await page.waitForTimeout(300);
     assert.equal(payrollReads(),controlBefore);
     const next=page.waitForEvent("download"); releasePdf();
     assert.match(await textOf(await next),/TOTAL NET PAY\s+GHS 500\.00/);
     await page.getByRole("radio",{name:"Overview",exact:true}).click();
     await expect(page.getByRole("heading",{name:"Overview",exact:true})).toBeVisible();
     await page.goBack();
     await expect(page.getByRole("heading",{name:"Reports",exact:true})).toBeVisible();
     console.log("PASS manager: same-month reuse then line and header invalidation interrupted old PDFs; fresh partial-period totals, scopes, unrelated event, Back");
   }else{
     assert.equal(payrollReads(),0);
     // Even if a test provider tried to deliver events, no disabled staff
     // payroll observer may start a read.
     event("payroll_run_lines",{id:lines[0].id});
     event("payroll_runs",{id:runs[0].id});
     await page.waitForTimeout(350);
     assert.equal(payrollReads(),0);
     await downloadAndCheck(/TOTAL COLLECTED.*GHS 1,000\.00/);
     console.log("PASS staff: payroll events caused no payroll reads; scoped payment PDF unchanged");
   }
   assert.equal(financeJoins.length,initialJoins,"no new Finance join across tab changes");
   assert.deepEqual(unexpected,[]);
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
