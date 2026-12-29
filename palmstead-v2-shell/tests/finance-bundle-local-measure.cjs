// Actual local Accounting with fictional records and intercepted network.
// Build locally with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:21771,
// NEXT_PUBLIC_SUPABASE_ANON_KEY=fictional-only, then run next start on
// 127.0.0.1:21770. Baseline and candidate use the same compiled route set.
// PALMSTEAD_WARM=1 includes navigation from the real Home route.
// PALMSTEAD_DEFERRED_REPORT_CHUNK names the compiled Reports-only asset for
// delayed/blocked chunk and reload checks. Omit for the eager baseline.
// PALMSTEAD_BUNDLE_RESULTS specifies the JSON output; pdftotext is required.
// CDP encoded bytes include headers and compression; decoded bytes are local
// compiled asset sizes. Wall/script durations are diagnostic, not SLAs.

const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const { writeFileSync, statSync } = require("node:fs");
const { performance } = require("node:perf_hooks");
const { execFileSync } = require("node:child_process");
const app = new URL(process.env.PALMSTEAD_REPORT_APP || "http://127.0.0.1:21770");
const api = new URL(process.env.PALMSTEAD_REPORT_API || "http://127.0.0.1:21771");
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
  const results=[];
 for (const actor of actors) for (const mode of (process.env.PALMSTEAD_WARM ? ["cold","warm"] : ["cold"])) {
   const manager = actor.role === "manager";
   const context = await browser.newContext({viewport:{width:390,height:880},timezoneId:manager?"America/Los_Angeles":"Pacific/Auckland",reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
   const expires = Math.floor(+instant/1000)+3600;
   const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
   const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({actor,session})=>{
      localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
      localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{actor,session});
   const requests=[], unexpected=[], sockets=[], financeJoins=[];
   await context.routeWebSocket(url=>url.origin === api.origin.replace("http:","ws:"), socket=>{
     sockets.push(socket.url());
     socket.onMessage(message=>{
       let frame;
       try { frame=JSON.parse(String(message)); } catch { return; }
       if(!Array.isArray(frame))return;
       const [join,ref,topic,event,payload]=frame;
       if(event==="phx_join"){
         if(topic==="realtime:finance-vaults-budgets-vendors-payroll")financeJoins.push(topic);
         const bindings=(payload?.config?.postgres_changes??[]).map((filter,index)=>({...filter,id:index+1}));
         socket.send(JSON.stringify([join,ref,topic,"phx_reply",{status:"ok",response:{postgres_changes:bindings}}]));
       } else if(event==="heartbeat" || event==="phx_leave"){
         socket.send(JSON.stringify([join,ref,topic,"phx_reply",{status:"ok",response:{}}]));
       }
     });
   });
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
      if(method==="HEAD")return route.fulfill({status:200,headers:{...cors,"content-range":(rows.length?"0-"+(rows.length-1):"*")+"/"+rows.length}});
      return visible(rows);
   });
   const page=await context.newPage();
   await page.clock.setFixedTime(instant);
   const cdp = await context.newCDPSession(page);
   await cdp.send("Performance.enable");
   await cdp.send("Network.enable");
   const urls = new Map();
   const finished = [];
   cdp.on("Network.responseReceived",e=>{if(e.type==="Script" && e.response.url.startsWith(app.origin+"/_next/")) urls.set(e.requestId,{url:e.response.url,fromDiskCache:e.response.fromDiskCache});});
   cdp.on("Network.loadingFinished",e=>{const info=urls.get(e.requestId);if(info)finished.push({...info,encoded:e.encodedDataLength});});
   let prev=new Set(), lastDuration=0, count=0;
   async function snapshot(label, start) {
     await page.waitForTimeout(500);
     const metrics = (await cdp.send("Performance.getMetrics")).metrics;
     const duration = metrics.find(x=>x.name==="ScriptDuration")?.value ?? 0;
     const captured=finished.slice(count);
     const current=captured.filter(r=>!prev.has(r.url)).map(r=>({...r,decoded:statSync(".next"+new URL(r.url).pathname.slice("/_next".length)).size}));
     const item={role:actor.role,mode,label,wallMs:Math.round(performance.now()-start),scriptMs:Math.round((duration-lastDuration)*1000),decoded:current.reduce((n,r)=>n+r.decoded,0),transfer:current.reduce((n,r)=>n+r.encoded,0),resources:current.map(r=>({...r,url:new URL(r.url).pathname})),reads:requests.splice(0),financeJoins:financeJoins.length,socketCount:sockets.length};
     results.push(item);
     count=finished.length; lastDuration=duration;for(const r of current)prev.add(r.url);
     console.log(JSON.stringify({role:item.role,label:item.label,wallMs:item.wallMs,scriptMs:item.scriptMs,decoded:item.decoded,transfer:item.transfer,resources:item.resources.length,reads:item.reads.length,sockets:sockets.length}));
   }
   let start=performance.now();
   if(mode==="warm"){
     await page.goto(new URL("/dashboard/default",app).toString(),{timeout:90000});
     await expect(page.getByRole("heading",{name:"Dashboard",exact:true})).toBeVisible({timeout:30000});
     await snapshot("home-startup",start);
     unexpected.length=0;
     if(!manager) await page.getByRole("button",{name:"Open sidebar",exact:true}).click();
     const link=page.getByRole("link",{name:manager?"Open Finance":"Accounting",exact:true});
     await expect(link).toBeVisible({timeout:15000});
     start=performance.now();
     await link.click();
   }else await page.goto(new URL("/dashboard/finance",app).toString(),{timeout:90000});
   await expect(page.getByRole("heading",{name:"Overview",exact:true})).toBeVisible({timeout:30000});
   await expect(page.getByText("Spending includes approved direct expenses",{exact:false})).toBeVisible({timeout:30000});
   await snapshot(mode==="warm"?"warm-overview":"cold-overview",start);
   if(mode==="warm"){
     assert.equal(financeJoins.length,1);
     await context.close();
     continue;
   }
   start=performance.now();
   await page.getByRole("radio",{name:"Reports & setup",exact:true}).click();
   await expect(page.getByRole("heading",{name:"Reports",exact:true})).toBeVisible();
   const button=page.getByRole("button",{name:"Download PDF",exact:true});
   await expect(button).toBeEnabled({timeout:30000});
   await snapshot("first-reports",start);
   start=performance.now();
   const downloadPromise=page.waitForEvent("download");
   await button.click();
   const download=await downloadPromise;
   assert.ok(download.suggestedFilename().includes("_report_"));
   const pdfText=execFileSync("pdftotext",["-layout",await download.path(),"-"],{encoding:"utf8"});
   assert.match(pdfText,manager ? /NET AFTER REPORTED AMOUNTS\s+GHS -460\.00/ : /TOTAL COLLECTED.*GHS 0\.00/);

   await snapshot("first-report-download",start);
   await page.goBack();
   await expect(page.getByRole("heading",{name:"Overview",exact:true})).toBeVisible();
   await page.goForward();
   await expect(page.getByRole("heading",{name:"Reports",exact:true})).toBeVisible();
   assert.equal(new URL(page.url()).searchParams.get("tab"),"reports");
   if(manager) {
     start=performance.now();
     await page.getByRole("radio",{name:"Payroll",exact:true}).click();
     await expect(page.getByRole("heading",{name:"Payroll",exact:true})).toBeVisible();
     await snapshot("first-payroll",start);
   }
   start=performance.now();
   await page.getByRole("radio",{name:"Client income",exact:true}).click();
   await expect(page.getByRole("heading",{name:"Payments ledger",exact:true})).toBeVisible({timeout:30000});
   await expect(page.getByText("No payments logged yet.",{exact:true})).toBeVisible({timeout:30000});
   await snapshot("first-payments",start);
   start=performance.now();
   await page.getByRole("tab",{name:"Commission",exact:true}).click();
   await expect(page.getByRole("heading",{name:"Commission",exact:true})).toBeVisible({timeout:30000});
   await snapshot("first-commission",start);
   assert.equal(financeJoins.length,1,"only one Finance realtime join through all tab changes");
   if(!manager){
     requests.length=0;
     await page.goto(new URL("/dashboard/finance?tab=payroll",app).toString());
     await expect(page.getByRole("heading",{name:"Overview",exact:true})).toBeVisible();
     await expect(page.getByText("Spending includes approved direct expenses",{exact:false})).toBeVisible();
     await expect(page.getByRole("heading",{name:"Payroll",exact:true})).toHaveCount(0);
     assert.ok(!requests.some(([table])=>table.startsWith("payroll_")));
   } else if(process.env.PALMSTEAD_DEFERRED_REPORT_CHUNK){
     const chunk=process.env.PALMSTEAD_DEFERRED_REPORT_CHUNK;
     let release;
     let requested=0;
     const delayed=new Promise(resolve=>{release=resolve;});
     const filter=url=>url.origin===app.origin && url.pathname.endsWith("/"+chunk);
     await page.route(filter,async route=>{requested++;await delayed;return route.continue();});
     await page.goto(new URL("/dashboard/finance?tab=reports",app).toString(),{waitUntil:"domcontentloaded"});
     await expect(page.getByRole("status").filter({hasText:"Opening reports"})).toBeVisible({timeout:10000});
     assert.ok(requested>0);
     release();
     await expect(page.getByRole("heading",{name:"Reports",exact:true})).toBeVisible();
     await expect(button).toBeEnabled({timeout:30000});
     await page.unroute(filter);
     await page.route(filter,route=>route.abort("failed"));
     await page.reload({waitUntil:"domcontentloaded"});
     await expect(page.getByRole("alert").filter({hasText:"Reports could not open"})).toBeVisible({timeout:30000});
     await page.unroute(filter);
     await page.getByRole("button",{name:"Reload reports",exact:true}).click();
     await expect(page.getByRole("heading",{name:"Reports",exact:true})).toBeVisible({timeout:30000});
     await expect(button).toBeEnabled({timeout:30000});
     console.log("PASS direct Reports deep link, delayed chunk, failed chunk and reload recovery");
   }
   assert.deepEqual(unexpected,[]);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
   await context.close();
  }
  writeFileSync(process.env.PALMSTEAD_BUNDLE_RESULTS || "/tmp/palm-bundle-results.json", JSON.stringify(results,null,2));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
