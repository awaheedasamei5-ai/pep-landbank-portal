// Fictional loopback-only global client search experiment on real Dashboard Home.
// No live accounts, records, or writes.
const assert=require("node:assert/strict");
const {chromium,expect}=require("@playwright/test");
const app=new URL(process.env.PALMSTEAD_SEARCH_APP||"http://127.0.0.1:21760");
const api=new URL(process.env.PALMSTEAD_SEARCH_API||"http://127.0.0.1:21761");
assert.equal(app.hostname,"127.0.0.1");assert.equal(api.hostname,"127.0.0.1");assert.notEqual(app.origin,api.origin);
const manager=process.env.PALMSTEAD_SEARCH_MANAGER==="1";
const actor={id:manager?"ff110000-1234-4abc-8010-000000000002":"ff110000-1234-4abc-8010-000000000001",agent_key:manager?"fictional-search-manager":"fictional-search-staff",name:manager?"Fictional manager":"Fictional staff",role:manager?"manager":"agent",active:true,email:manager?"manager@example.test":"staff@example.test"};
const instant=new Date("2026-12-28T20:00:00Z");
const baseline=process.env.PALMSTEAD_SEARCH_BASELINE==="1";
const leadId=i=>"ab000000-1234-4abc-8010-"+String(i).padStart(12,"0");
const row=(i,name,contact,agent_key=actor.agent_key,deleted_at=null)=>({id:leadId(i),name,contact,agent_key,deleted_at,date_added:"2026-12-28"});
const partials=Array.from({length:8},(_,i)=>row(100+i,"Abena Ama Example "+i,"0241234567"+i));
const exact=row(200,"Ama Example","024 123 4567"),sameName=row(201,"Ama Example","055 000 0001");
const other=row(202,"Current Other","0200000001","fictional-other-staff");
const archived=row(203,"Archived Example","0200000002",actor.agent_key,instant.toISOString());
const all=[...partials,exact,sameName,other,archived];
const leadCalls=[];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 const ctx=await browser.newContext({viewport:{width:390,height:880},timezoneId:"Africa/Accra",reducedMotion:"reduce",serviceWorkers:"block"});
 try{
  const expires=Math.floor(+instant/1000)+3600;
  const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
  const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
  await ctx.addInitScript(({actor,session})=>{
   localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
   localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
  },{actor,session});
  const calls=[],blocked=[];
  await ctx.routeWebSocket(url=>url.origin===api.origin.replace("http:","ws:"),socket=>socket.close());
  await ctx.route("**/*",async route=>{
   const req=route.request(),url=new URL(req.url()),method=req.method();
   if(url.origin===app.origin)return ["GET","HEAD"].includes(method)?route.continue():route.abort();
   if(url.origin!==api.origin)return route.abort();
   const cors={"access-control-allow-origin":app.origin,"access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,PATCH,OPTIONS,HEAD","access-control-expose-headers":"content-range"};
   if(method==="OPTIONS")return route.fulfill({status:204,headers:cors});
   const send=(json,status=200,headers={})=>route.fulfill({json,status,headers:{...cors,...headers}});
   const object=(req.headers().accept||"").includes("vnd.pgrst.object");
   const table=url.pathname.split("/").at(-1);
   const visible=rows=>method==="HEAD"?route.fulfill({status:200,headers:{...cors,"content-range":(rows.length?"0-"+(rows.length-1):"*")+"/"+rows.length}}):object?send(rows[0]??null):send(rows,200,{"content-range":(rows.length?"0-"+(rows.length-1):"*")+"/"+rows.length});
   if(url.pathname==="/auth/v1/user")return send(session.user);
   if(table==="has_permission" && method==="POST"){
    const name=req.postDataJSON().p_key;assert.equal(typeof name,"string");
    calls.push({name,at:Date.now()});
    return send(!name.endsWith(".manage"));
   }
   if(table==="app_data_versions")return visible([{generation:"fictional-version"}]);
   if(table==="profiles"&&method==="PATCH")return route.fulfill({status:204,headers:cors});
   if(table==="profiles")return visible([actor]);
   if(table==="app_config"&&object)return send({});
   if(table==="read_sve_management_meter")return send({status:"collecting",month:"2026-12-01"});
   if(table==="get_company_news_home_cached")return send({server_now:instant.toISOString(),items:[]});
   if(table==="read_staff_confirmed_plan_streak")return send({day:"2026-12-28",window_start:"2026-12-28",run_count:0,run_start:null,last_confirmed:null});
   if(table==="read_sve_personal_meter")return send({status:"collecting",month:"2026-12-01"});
   if(table==="attendance_site_visit_leave_dates")return send([]);
   if(table==="read_staff_plan_deadline")return send({day:"2026-12-28",cutoff:"09:30"});
   if(table==="preview_staff_plan_receipt")return send({status:"ready",day:"2026-12-28",revision:"0".repeat(32),tasks:[]});
   if(table==="leads"&&(method==="GET"||method==="HEAD")){
    const select=url.searchParams.get("select");
    const owner=url.searchParams.get("agent_key");
    const active=url.searchParams.get("deleted_at");
    const id=url.searchParams.get("id");
    let rows=all.filter(r=>manager||r.agent_key===actor.agent_key);
    if(owner?.startsWith("eq."))rows=rows.filter(r=>r.agent_key===owner.slice(3));
    if(active==="is.null")rows=rows.filter(r=>r.deleted_at===null);
    if(id?.startsWith("eq."))rows=rows.filter(r=>r.id===id.slice(3));
    if(select==="*"&&!id){leadCalls.push({owner,active,rows:rows.length});assert.equal(active,"is.null");}
    return visible(rows);
   }
   if(method==="GET"||method==="HEAD")return visible([]);
   blocked.push([method,table]);return send({message:"Fixture blocks writes"},405);
  });
  const page=await ctx.newPage();await page.clock.setFixedTime(instant);
  await page.goto(new URL("/dashboard/default",app).href,{timeout:90000});
  await expect(page.getByRole("navigation",{name:"Palmstead shortcuts"})).toBeVisible({timeout:45000});
  const before=leadCalls.length;
  const search=page.locator('button[aria-label="Search Palmstead"]:visible,button[aria-label="Search"]:visible').first();
  await expect(search).toBeVisible({timeout:45000});
  await search.click();
  const input=page.getByPlaceholder("Search dashboards, clients, and more…");
  await expect(input).toBeVisible();
  await input.fill("A");
  await page.waitForTimeout(500);
  assert.equal(leadCalls.length,before);
  await input.fill("Ama Example");
  const items=page.locator('[cmdk-item][data-value^="client-"]');
  await expect(items).toHaveCount(8,{timeout:45000});
  const names=await items.allTextContents();
  if(baseline){
   assert.ok(names.every(s=>s.includes("Abena Ama Example")));
   console.log(JSON.stringify({baseline,manager,names,leadCalls}));
   return;
  }
  await expect(items.nth(0)).toContainText("024 123 4567");
  await expect(items.nth(1)).toContainText("055 000 0001");
  assert.equal(await page.evaluate(()=>location.pathname),"/dashboard/default");
  await input.fill("+233 24 123 4567");
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText("024 123 4567");
  await input.fill("Current Other");
  if(manager)await expect(items.first()).toContainText("Current Other");
  else await expect(items).toHaveCount(0);
  await input.fill("Archived Example");
  await expect(items).toHaveCount(0);
  await input.fill("Ama Example");
  await expect(items).toHaveCount(8);
  // Explicitly select the second exact name (a different lead/phone) from the touch dialog.
  await items.nth(1).click();
  await page.waitForURL(url=>url.pathname==="/dashboard/pipeline/"+sameName.id,{timeout:45000});
  console.log(JSON.stringify({baseline,manager,names,leadCalls,destination:new URL(page.url()).pathname,blocked}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
