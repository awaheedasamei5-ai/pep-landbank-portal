// Actual local Next leave routes; all data, auth and closure responses fictional.
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const app = new URL(process.env.PALMSTEAD_LEAVE_APP || "http://127.0.0.1:21980");
const api = new URL(process.env.PALMSTEAD_LEAVE_API || "http://127.0.0.1:21981");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const id = n => "ff201010-1234-4abc-8010-" + String(n).padStart(12,"0");
const actor = {id:id(2),agent_key:"fixture-staff",name:"Fictional staff",role:"agent",active:true,email:"staff@example.test"};
const rows = [{id:id(10),agent_key:actor.agent_key,agent_name:actor.name,dates:["2026-12-30"],status:"approved",year:2026,created_at:"2026-12-01T00:00:00Z",days_count:1,used_confirmed_at:"2026-12-30T20:00:00Z",deduct_quota:true}];
const holidays=[];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try {
  for(const timezoneId of ["Africa/Accra","America/Los_Angeles","Pacific/Auckland"]) {
   const instant=new Date("2026-12-31T23:59:00Z");
   const context=await browser.newContext({viewport:{width:390,height:880},timezoneId,reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
   const expires=Math.floor(+instant/1000)+172800;
   const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
   const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({actor,session})=>{
    localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
    localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{actor,session});
   const reads=[],unexpected=[],availability=[],draftWrites=[];
   await context.routeWebSocket(url=>url.origin===api.origin.replace("http:","ws:"), socket=>socket.close());
   await context.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method();
    if(url.origin===app.origin)return ["GET","HEAD"].includes(method)?route.continue():route.abort();
    if(url.origin!==api.origin)return route.abort();
    const cors={"access-control-allow-origin":app.origin,"access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,PATCH,OPTIONS","access-control-expose-headers":"content-range"};
    if(method==="OPTIONS")return route.fulfill({status:204,headers:cors});
    const send=(json,status=200,headers={})=>route.fulfill({json,status,headers:{...cors,...headers}});
    const object=(req.headers().accept||"").includes("vnd.pgrst.object");
    const table=url.pathname.split("/").at(-1);
    const visible=list=>object?send(list[0]??null):send(list,200,{"content-range":(list.length?"0-"+(list.length-1):"*")+"/"+list.length});
    if(url.pathname==="/auth/v1/user")return send(session.user);
    if(table==="has_permission")return send(true);
    if(table==="profiles" && method==="PATCH")return route.fulfill({status:204,headers:cors});
    if(table==="profiles")return visible([actor]);
    if(table==="app_config")return visible([{id:1,leave_total_days:22,quote_company_name:"Fictional company"}]);
    if(table==="get_leave_conflict_dates"){availability.push(req.postDataJSON());return send([]);}
    if(table==="is_agent_on_leave")return send(false);
    if(table==="attendance_site_visit_leave_dates")return send([],200,{"content-range":"*/0"});
    if(table==="next_leave_request_no")return send("FIXTURE-LEAVE-1");
    if(table==="leave_requests"&&method==="POST"){
      const payload=req.postDataJSON();draftWrites.push(payload);
      assert.equal(payload.agent_key,actor.agent_key);assert.equal(payload.year,2027);
      assert.deepEqual(payload.dates,["2027-01-04"]);assert.equal(payload.days_count,1);
      assert.equal(payload.status,"planned");assert.equal(payload.letter_text,"Fictional final draft letter.");
      return send({...payload,id:id(99),created_at:"2027-01-01T00:01:00Z"},201);
    }
    if(method!=="GET"){unexpected.push([method,table]);return send({message:"Fixture blocks writes"},405);}
    if(table==="leave_holidays"){reads.push({table});return visible(holidays);}
    if(table!=="leave_requests")return visible([]);
    const q=url.searchParams,select=q.get("select"),owner=q.get("agent_key")?.slice(3),status=q.get("status")?.slice(4,-1).split(","),offset=Number(q.get("offset")||0),limit=Number(q.get("limit")||250);
    let matching=rows.filter(r=>(r.agent_key===actor.agent_key)&&(!owner||r.agent_key===owner)&&(!status||status.includes(r.status))&&(q.get("is_emergency")!=="eq.false"||!r.is_emergency));
    let list=matching.slice(offset,offset+Math.min(limit,137));
    if(select!=="*")list=list.map(r=>Object.fromEntries(select.split(",").map(k=>[k,r[k]])));
    reads.push({table,select,owner,status,offset,count:list.length,bytes:Buffer.byteLength(JSON.stringify(list))});
    return send(list,200,{"content-range":(list.length?offset+"-"+(offset+list.length-1):"*")+"/"+matching.length});
   });
   const page=await context.newPage();
   await page.clock.setFixedTime(instant);
   const go=async path=>page.goto(new URL(path,app).toString(),{timeout:90000});
   const assertPeriod=async (day,year,title)=>{
    await expect(page.getByText("Ghana date: "+day,{exact:true})).toBeVisible({timeout:50000});
    await expect(page.getByText("Annual allowance for "+year+". Submit separate requests for different calendar years.",{exact:true})).toBeVisible();
    await expect(page.getByText(title,{exact:true})).toBeVisible({timeout:30000});
   };
   await go("/dashboard/leave");
   await page.getByRole("link",{name:"Request leave",exact:true}).click();
   await assertPeriod("31 December 2026",2026,"December 2026");
   await expect(page.getByText("Confirmed used: 1",{exact:true})).toBeVisible();
   await expect.poll(()=>availability.some(r=>r.p_start_date==="2026-01-01")).toBe(true);
   await page.locator('[data-date="2026-12-31"]').click();
   const letter=page.getByRole("textbox",{name:"Review your leave letter"});
   await expect(letter).toBeVisible();
   await expect(letter).toHaveValue(/Date: 31 December 2026/);
   await letter.fill("Fictional edited letter retained at midnight.");
   await page.clock.setFixedTime(new Date("2027-01-01T00:01:00Z"));
   await page.evaluate(()=>window.dispatchEvent(new Event("focus")));
   await assertPeriod("1 January 2027",2026,"December 2026");
   await expect(letter).toHaveValue("Fictional edited letter retained at midnight.");
   const save=page.getByRole("button",{name:"Save as Draft",exact:true});
   await expect(save).toBeEnabled();await save.click();
   await expect(page.getByRole("alert").filter({hasText:"A selected date has passed in Ghana"})).toBeVisible();
   await page.getByRole("button",{name:"Go to current Ghana month",exact:true}).click();
   await assertPeriod("1 January 2027",2026,"January 2027");
   await expect(letter).toHaveValue("Fictional edited letter retained at midnight.");
   await page.getByRole("button",{name:"2026-12-31",exact:true}).click();
   await assertPeriod("1 January 2027",2027,"January 2027");
   await page.locator('[data-date="2027-01-04"]').click();
   await expect(letter).toHaveValue(/Date: 1 January 2027/);
   await expect(letter).toHaveValue(/4 January 2027/);
   await expect.poll(()=>availability.some(r=>r.p_start_date==="2027-01-01")).toBe(true);
   await expect(save).toBeEnabled();assert.deepEqual(draftWrites,[],"expired selection must not write");
   await letter.fill("Fictional final draft letter.");await save.click();
   await expect(page).toHaveURL(/\/dashboard\/leave\/requests$/,{timeout:30000});assert.equal(draftWrites.length,1);
   await page.clock.setFixedTime(new Date("2027-01-01T10:00:00Z"));
   await go("/dashboard/leave/requests/new?year=bad&month=99");
   await assertPeriod("1 January 2027",2027,"January 2027");
   await go("/dashboard/leave/requests/new?intent=plan&year=2027&month=1");
   await assertPeriod("1 January 2027",2027,"February 2027");
   await page.locator('[data-date="2027-02-01"]').click();
   await expect(page.getByText(/Scheduled submission: 25 January 2027/)).toBeVisible();
   await go("/dashboard/leave/requests/new?intent=plan&year=2026&month=11");
   await assertPeriod("1 January 2027",2026,"December 2026");
   await page.locator('[data-date="2026-12-31"]').click();
   await expect(page.getByText("2026-12-31: Past date.",{exact:true})).toBeVisible();
   await expect(letter).toHaveCount(0);
   assert.deepEqual(unexpected,[]);
   console.log("PASS",timezoneId,"actual Dashboard→Request leave, Ghana rollover, preserved letter, expired selection blocked, explicit and malformed periods, one exact fictional draft write only");
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
