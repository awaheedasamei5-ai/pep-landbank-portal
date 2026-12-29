// Actual local Accounting route with fictional records and network isolation.
// Run Next on loopback with fake Supabase URL (no credentials or real data).
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const app = new URL(process.env.PALMSTEAD_REPORT_APP || "http://127.0.0.1:21760");
const api = new URL(process.env.PALMSTEAD_REPORT_API || "http://127.0.0.1:21761");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const instant = new Date("2027-01-01T00:05:00Z");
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
   const context = await browser.newContext({viewport:{width:390,height:880},timezoneId:manager?"America/Los_Angeles":"Pacific/Auckland",reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
   const expires = Math.floor(+instant/1000)+3600;
   const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
   const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({actor,session})=>{
      localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
      localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{actor,session});
   const requests=[], unexpected=[];
   await context.routeWebSocket(url=>url.origin === api.origin.replace("http:","ws:"), socket=>socket.close());
   await context.route("**/*",async route=>{
      const req=route.request(), url=new URL(req.url()), method=req.method();
      if(url.origin===app.origin)return ["GET","HEAD"].includes(method)?route.continue():route.abort();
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
        return visible(["2026-12","2027-01"].includes(month)?[{agent_key:"fixture-staff",agent_name:"Fictional staff",personal:month==="2026-12"?120:80,pool_share:0,total:month==="2026-12"?120:80}]:[]);
      }
      if(table==="downloads" && method==="POST")return send({},201); // fictional local audit only
      if(method!=="GET"){unexpected.push([method,table]);return send({message:"Fixture blocks writes"},405);}
      if(table==="app_config" && object)return send({quote_company_name:"Fictional company"});
      if(!facts[table])return visible([]);
      let rows=[...facts[table]];
      for(const [key,val] of url.searchParams){
        if(val.startsWith("gte."))rows=rows.filter(r=>r[key]>=val.slice(4));
        if(val.startsWith("lte."))rows=rows.filter(r=>r[key]<=val.slice(4));
        if(val.startsWith("eq."))rows=select(rows,key,val.slice(3));
        if(val.startsWith("in.("))rows=rows.filter(r=>val.slice(4,-1).split(",").includes(String(r[key])));
      }
      requests.push([table,url.searchParams.toString()]);
      return visible(rows);
   });
   const page=await context.newPage();
   await page.clock.setFixedTime(instant);
   await page.goto(new URL("/dashboard/finance?tab=reports",app).toString(),{timeout:90000});
   const from=page.locator('input[type="date"]').nth(0), to=page.locator('input[type="date"]').nth(1);
   await expect(page.getByRole("heading",{name:"Reports", exact:true})).toBeVisible({timeout:45000});
   await expect(from).toHaveValue("2027-01-01");
   await expect(to).toHaveValue("2027-01-31");
   const combos=page.getByRole("combobox");
   await combos.nth(1).click();
   await page.getByRole("option",{name:"Last month",exact:true}).click();
   await expect(from).toHaveValue("2026-12-01");
   await expect(to).toHaveValue("2026-12-31");
   const button=page.getByRole("button",{name:"Download PDF",exact:true});
   await expect(button).toBeEnabled({timeout:30000});
   if(manager){
      await expect(page.getByText("Net (mixed periods)",{exact:true})).toHaveCount(0);
      await expect(page.getByText("GHS 630.00",{exact:true})).toBeVisible();
      await from.fill("2026-12-31");
      await expect(combos.nth(1)).toHaveText("Custom");
      await expect(page.getByText("Net (mixed periods)",{exact:true})).toBeVisible({timeout:30000});
      await expect(page.getByText("GHS 430.00",{exact:true})).toBeVisible();
      await to.fill("2027-01-01");
      await expect(page.getByText("GHS -30.00",{exact:true})).toBeVisible({timeout:30000});
      await expect(page.getByText("Payments and expenses: 2026-12-31 to 2027-01-01",{exact:true})).toBeVisible();
      await expect(page.getByText("Commission and payroll: full months 2026-12 to 2027-01",{exact:false})).toBeVisible();
      await expect(button).toBeEnabled();
      if (process.env.PALMSTEAD_REPORT_SCOPE_FIXTURE_PDFS) await page.screenshot({path:process.env.PALMSTEAD_REPORT_SCOPE_FIXTURE_PDFS+"/phone-summary.png",fullPage:true});
      const downloading=page.waitForEvent("download");
      await button.click();
      const download=await downloading;
      const pdf=await download.path();
      const extracted=execFileSync("pdftotext",["-layout",pdf,"-"],{encoding:"utf8"});
      assert.match(extracted,/NET AFTER REPORTED AMOUNTS\s+GHS -30\.00/);
      assert.match(extracted,/not a day-only net/);
      assert.equal(download.suggestedFilename(),"summary_report_2026-12-31_2027-01-01.pdf");
      await combos.nth(0).click();
      await page.getByRole("option",{name:"Commission",exact:true}).click();
      await expect(page.getByText("Commission · Full months: 2026-12 to 2027-01",{exact:true})).toBeVisible();
      await expect(from).toHaveValue("2026-12-31");
      await expect(to).toHaveValue("2027-01-01");
      await expect(combos.nth(1)).toHaveText("Custom");
      await combos.nth(0).click();
      await page.getByRole("option",{name:"Payroll",exact:true}).click();
      await expect(page.getByText("Payroll · Full months: 2026-12 to 2027-01",{exact:true})).toBeVisible();
      if (process.env.PALMSTEAD_REPORT_SCOPE_FIXTURE_PDFS) await page.screenshot({path:process.env.PALMSTEAD_REPORT_SCOPE_FIXTURE_PDFS+"/phone-payroll.png",fullPage:true});
   }else{
      await expect(page.getByText("GHS 1,000.00 approved",{exact:false})).toBeVisible();
      await from.fill("2026-12-31");
      await to.fill("2027-01-01");
      await expect(page.getByText("Payments · 2026-12-31 to 2027-01-01",{exact:true})).toBeVisible();
      assert.ok(!requests.some(([table])=>["get_commission_breakdown","payroll_runs","payroll_run_lines"].includes(table)));
      await combos.nth(0).click();
      await expect(page.getByRole("option",{name:"Financial summary",exact:true})).toHaveCount(0);
      await expect(page.getByRole("option",{name:"Payroll",exact:true})).toHaveCount(0);
      await page.getByRole("option",{name:"My expenses",exact:true}).click();
      await expect(page.getByText("GHS 50.00 approved",{exact:false})).toBeVisible();
      assert.ok(requests.filter(([table])=>table==="payments").every(([,query])=>query.includes("agent_key=eq.fixture-staff")));
      assert.ok(requests.filter(([table])=>table==="expenses").every(([,query])=>query.includes("logged_by=eq.fixture-staff")));
   }
   assert.deepEqual(unexpected,[]);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
   console.log("PASS",actor.role,"390px Ghana quick ranges, exact date selection and scoped preview");
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
