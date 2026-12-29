// Actual local Accounting route with fictional records and network isolation.
// PALMSTEAD_EXPECT_BASELINE=1 measures old month rereads and unlocked controls.
// Run Next on loopback with fake Supabase URL (no credentials or real data).
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const app = new URL(process.env.PALMSTEAD_REPORT_APP || "http://127.0.0.1:21760");
const api = new URL(process.env.PALMSTEAD_REPORT_API || "http://127.0.0.1:21761");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const instant = new Date("2026-12-28T18:00:00Z");
const baseline=process.env.PALMSTEAD_EXPECT_BASELINE==="1";
const id = n => "ff101010-1234-4abc-8010-" + String(n).padStart(12,"0");
const actors = [{id:id(1),agent_key:"fixture-manager",name:"Fictional manager",role:"manager",active:true,email:"manager@example.test"},{id:id(2),agent_key:"fixture-staff",name:"Fictional staff",role:"agent",active:true,email:"staff@example.test"}];
const payments = [
  {id:id(14),agent_key:"fixture-staff",client_name:"January fictional buyer",amount:31.27,status:"approved",payment_date:"2026-01-05",payment_method:"Cash",leads:null},
  {id:id(10),agent_key:"fixture-staff",client_name:"Fictional buyer",amount:1000, status:"approved",payment_date:"2026-12-31",payment_method:"Cash",leads:null},
  {id:id(11),agent_key:"fixture-staff",client_name:"Fictional buyer",amount:500,status:"pending",payment_date:"2026-12-31",payment_method:"Cash",leads:null},
  {id:id(12),agent_key:"other-staff",client_name:"Other buyer",amount:200,status:"approved",payment_date:"2026-12-05",payment_method:"Cash",leads:null},
  {id:id(13),agent_key:"other-staff",client_name:"Outside period",amount:9999,status:"approved",payment_date:"2026-11-30",payment_method:"Cash",leads:null},
];
const expenses = [{id:id(21),category:"January fictional travel",amount:2.50,status:"approved",expense_date:"2026-01-05",payment_method:"Cash",logged_by:"fixture-staff",logged_by_name:"Fictional staff"},{id:id(20),category:"Fictional travel",amount:50,status:"approved",expense_date:"2026-12-31",payment_method:"Cash",logged_by:"fixture-staff",logged_by_name:"Fictional staff"}];
const runs = [{id:id(30),period:"2026-12",status:"signed_off"},{id:id(31),period:"2027-01",status:"draft"}];
const lines = runs.map((r,i)=>({id:id(40+i),payroll_run_id:r.id,payroll_staff_id:id(2),staff_name:"Fictional staff",component_type:"earning",amount:i===0?400:380}));
const facts = {payments,expenses,payroll_runs:runs,payroll_run_lines:lines};
function select(s,key,expected) {
  return s.filter(r => r[key] === expected);
}
(async()=>{
 const browser = await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try {
  for (const actor of (baseline?actors.slice(0,1):actors)) {
   const manager = actor.role === "manager";
   const context = await browser.newContext({viewport:{width:390,height:880},timezoneId:manager?"America/Los_Angeles":"Pacific/Auckland",reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
   const expires = Math.floor(+instant/1000)+3600;
   const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
   const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({actor,session})=>{
      localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
      localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{actor,session});
   const requests=[], unexpected=[];
   let logoGate=null, logoRequested=null, holdPayroll=null;
   function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
   await context.routeWebSocket(url=>url.origin === api.origin.replace("http:","ws:"), socket=>socket.close());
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
      if(table==="profiles" && method==="PATCH")return route.fulfill({status:204,headers:cors});
      if(table==="profiles")return visible(url.searchParams.has("id")?[actor]:actors);
      if(table==="get_commission_breakdown" && method==="POST"){
        const month=req.postDataJSON().p_month;
        requests.push([table,month]);
        const amount={"2026-11":25,"2026-12":120,"2027-01":80}[month];
        return visible(amount?[{agent_key:"fixture-staff",agent_name:"Fictional staff",personal:amount,pool_share:0,total:amount}]:[]);
      }
      if(table==="downloads" && method==="POST")return send({},201); // fictional local audit only
      if(method!=="GET"){unexpected.push([method,table]);return send({message:"Fixture blocks writes"},405);}
      if(table==="app_config" && object)return send({quote_company_name:"Fictional company",receipt_logo_image:null});
      if(!facts[table])return visible([]);
      let rows=[...facts[table]];
      if(table==="payments"&&url.searchParams.get("order")?.startsWith("created_at"))rows=[];
      for(const [key,val] of url.searchParams){
        if(val.startsWith("gte."))rows=rows.filter(r=>r[key]>=val.slice(4));
        if(val.startsWith("lte."))rows=rows.filter(r=>r[key]<=val.slice(4));
        if(val.startsWith("eq."))rows=select(rows,key,val.slice(3));
        if(val.startsWith("in.("))rows=rows.filter(r=>val.slice(4,-1).split(",").includes(String(r[key])));
      }
      requests.push([table,url.searchParams.toString()]);
      if(table==="payroll_runs"&&holdPayroll)await holdPayroll.promise;
      return visible(rows);
   });
   const page=await context.newPage();
   await page.clock.setFixedTime(instant);
   await page.goto(new URL("/dashboard/finance?tab=reports",app).toString(),{timeout:90000});
   const from=page.locator('input[type="date"]').nth(0), to=page.locator('input[type="date"]').nth(1);
   await expect(page.getByRole("heading",{name:"Reports", exact:true})).toBeVisible({timeout:45000});
   await expect(from).toHaveValue("2026-12-01");
   await expect(to).toHaveValue("2026-12-31");
   const combos=page.getByRole("combobox");
   const button=page.getByRole("button",{name:"Download PDF",exact:true});
   const textOf=async download=>execFileSync("pdftotext",["-layout",await download.path(),"-"],{encoding:"utf8"});
   await expect(button).toBeEnabled({timeout:30000});
   const downloads=[];
   page.on("download",item=>downloads.push(item));
   async function holdPdf(){
     logoGate=deferred();logoRequested=deferred();
     await button.click();
     await Promise.race([logoRequested.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error("PDF logo request not started")),10000))]);
     await expect(page.getByRole("button",{name:"Preparing PDF…",exact:true})).toBeDisabled();
   }
   function releasePdf(){logoGate.resolve();logoGate=null;}
   const reportReads=rows=>({
      commission:rows.filter(([table])=>table==="get_commission_breakdown").length,
      runs:rows.filter(([table,query])=>table==="payroll_runs"&&query.includes("period=gte.")).length,
      lines:rows.filter(([table,query])=>table==="payroll_run_lines"&&query.includes("payroll_run_id=in.")).length,
      payments:rows.filter(([table,query])=>table==="payments"&&query.includes("payment_date=gte.")).length,
      expenses:rows.filter(([table,query])=>table==="expenses"&&query.includes("expense_date=gte.")).length,
   });
   async function assertLocked(){
     await expect(combos.nth(0)).toBeDisabled();
     await expect(combos.nth(1)).toBeDisabled();
     await expect(from).toBeDisabled();
     await expect(to).toBeDisabled();
     await expect(page.getByText("Report section and dates are locked while the PDF prepares.")).toBeVisible();
   }
   async function assertUnlocked(){
     await expect(combos.nth(0)).toBeEnabled();
     await expect(combos.nth(1)).toBeEnabled();
     await expect(from).toBeEnabled();
     await expect(to).toBeEnabled();
     await expect(button).toBeEnabled({timeout:30000});
   }
   if(manager){
      await combos.nth(1).click();
      await page.getByRole("option",{name:"This year",exact:true}).click();
      await expect(from).toHaveValue("2026-01-01");
      await expect(to).toHaveValue("2026-12-31");
      await expect(page.getByText("GHS 10,632.77",{exact:true})).toBeVisible({timeout:30000});
      await expect(button).toBeEnabled();
      const before=requests.length;
      await from.fill("2026-01-08");
      await expect(page.getByText("GHS 10,604.00",{exact:true})).toBeVisible({timeout:30000});
      await expect(button).toBeEnabled();
      const same=reportReads(requests.slice(before));
      assert.deepEqual(same,{commission:baseline?12:0,runs:baseline?1:0,lines:baseline?1:0,payments:1,expenses:1});
      console.log("Same-month change:",JSON.stringify(same));
      await holdPdf();
      if(baseline){
        await expect(from).toBeEnabled();
        await from.fill("2026-01-09");
        const next=page.waitForEvent("download");releasePdf();
        const old=await next;
        assert.equal(old.suggestedFilename(),"summary_report_2026-01-08_2026-12-31.pdf");
        await expect(from).toHaveValue("2026-01-09");
        console.log("BASELINE: old selected PDF saved after visible date changed");
        await context.close();
        continue;
      }
      await assertLocked();
      // Browser keyboard cannot edit a disabled field, even with an attempted fill.
      await from.press("ArrowUp");
      await expect(from).toHaveValue("2026-01-08");
      await expect(to).toHaveValue("2026-12-31");
      const next=page.waitForEvent("download");releasePdf();
      const report=await next;
      assert.equal(report.suggestedFilename(),"summary_report_2026-01-08_2026-12-31.pdf");
      assert.match(await textOf(report),/NET AFTER REPORTED AMOUNTS\s+GHS 10,604\.00/);
      await assertUnlocked();
      // Re-focus after the existing 30s cache freshness window, while
      // the PDF is still preparing. A new read of a canonical month source
      // must abort the old PDF, unlock inputs, and permit retry.
      const saved=downloads.length;
      await holdPdf();
      await assertLocked();
      const refocus=requests.length;
      holdPayroll=deferred();
      await page.clock.setFixedTime(new Date(+instant+40_000));
      await page.evaluate(()=>window.dispatchEvent(new Event("visibilitychange")));
      await expect.poll(()=>reportReads(requests.slice(refocus)).runs,{timeout:10000}).toBeGreaterThan(0);
      releasePdf();
      await expect(page.getByRole("alert").filter({hasText:"The report changed while the PDF was preparing."})).toBeVisible({timeout:10000});
      assert.equal(downloads.length,saved);
      await expect(from).toBeEnabled();
      await expect(to).toBeEnabled();
      holdPayroll.resolve();holdPayroll=null;
      await assertUnlocked();
      const retry=page.waitForEvent("download");
      await button.click();
      assert.match(await textOf(await retry),/NET AFTER REPORTED AMOUNTS\s+GHS 10,604\.00/);
      await assertUnlocked();
      const crossing=requests.length;
      await to.fill("2026-11-30");
      await expect(page.getByText("GHS 9,974.00",{exact:true})).toBeVisible({timeout:30000});
      await expect(button).toBeEnabled();
      const crossed=reportReads(requests.slice(crossing));
      assert.deepEqual(crossed,{commission:11,runs:1,lines:0,payments:1,expenses:1});
      console.log("Month boundary change:",JSON.stringify(crossed));
      await combos.nth(0).click();
      await page.getByRole("option",{name:"Commission",exact:true}).click();
      await expect(page.getByText("GHS 25.00 total",{exact:false})).toBeVisible();
      await expect(button).toBeEnabled();
      const commissionDownload=page.waitForEvent("download");
      await button.click();
      const commission=await commissionDownload;
      assert.equal(commission.suggestedFilename(),"commission_report_2026-01-08_2026-11-30.pdf");
      assert.match(await textOf(commission),/GHS 25\.00/);
      await assertUnlocked();
   }else{
      await expect(page.getByText("GHS 1,000.00 approved",{exact:false})).toBeVisible();
      await holdPdf();
      await assertLocked();
      const next=page.waitForEvent("download");releasePdf();
      const report=await next;
      assert.equal(report.suggestedFilename(),"my_payments_report_2026-12-01_2026-12-31.pdf");
      assert.match(await textOf(report),/GHS 1,000\.00/);
      await assertUnlocked();
      await from.fill("2026-12-30");
      await expect(button).toBeEnabled();
      await combos.nth(0).click();
      await expect(page.getByRole("option",{name:"Financial summary",exact:true})).toHaveCount(0);
      await expect(page.getByRole("option",{name:"Payroll",exact:true})).toHaveCount(0);
      await page.getByRole("option",{name:"My expenses",exact:true}).click();
      await expect(page.getByText("GHS 50.00 approved",{exact:false})).toBeVisible();
      assert.ok(requests.filter(([table,query])=>table==="payments"&&query.includes("payment_date=gte.")).every(([,query])=>query.includes("agent_key=eq.fixture-staff")));
      assert.ok(requests.filter(([table,query])=>table==="expenses"&&query.includes("expense_date=gte.")).every(([,query])=>query.includes("logged_by=eq.fixture-staff")));
      assert.ok(!requests.some(([table])=>["get_commission_breakdown","payroll_runs","payroll_run_lines"].includes(table)));
   }
   assert.deepEqual(unexpected,[]);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
   console.log("PASS",actor.role,"390px month reads, exact PDF selection lock and scoped preview");
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
