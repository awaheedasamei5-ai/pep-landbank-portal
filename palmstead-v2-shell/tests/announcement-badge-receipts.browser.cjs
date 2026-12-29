// Fictional loopback-only Company News bell measurement on actual Dashboard Home.
// No real accounts, notification writes, or data.
const assert=require("node:assert/strict");
const {chromium,expect}=require("@playwright/test");
const app=new URL(process.env.PALMSTEAD_BADGE_APP||"http://127.0.0.1:21760");
const api=new URL(process.env.PALMSTEAD_BADGE_API||"http://127.0.0.1:21761");
assert.equal(app.hostname,"127.0.0.1");assert.equal(api.hostname,"127.0.0.1");assert.notEqual(app.origin,api.origin);
const manager=process.env.PALMSTEAD_BADGE_MANAGER==="1";
const actor={id:manager?"ff110000-1234-4abc-8010-000000000002":"ff110000-1234-4abc-8010-000000000001",agent_key:manager?"fictional-news-manager":"fictional-news-staff",name:manager?"Fictional manager":"Fictional staff",role:manager?"manager":"agent",active:true,email:manager?"manager@example.test":"staff@example.test"};
const instant=new Date("2026-12-28T20:00:00Z");
const mode=process.env.PALMSTEAD_BADGE_MODE||"large";
const denied=mode==="denied";
const id=i=>"ab000000-1234-4abc-8010-"+String(i).padStart(12,"0");
const live={id:id(1),publish_at:new Date(+instant-5000).toISOString(),expires_at:new Date(+instant+300000).toISOString()};
const already={id:id(2),publish_at:new Date(+instant+60000).toISOString(),expires_at:null};
const future={id:id(3),publish_at:new Date(+instant+120000).toISOString(),expires_at:new Date(+instant+180000).toISOString()};
const readLive={id:id(4),publish_at:new Date(+instant-5000).toISOString(),expires_at:null};
const usable=mode==="empty"?[]:mode==="many"?[live,readLive,...Array.from({length:75},(_,i)=>({id:id(1000+i),publish_at:live.publish_at,expires_at:null}))]:manager?[live,already,future,readLive]:[live,readLive];
const receipts=[id(2),id(4),...Array.from({length:mode==="large"?999:mode==="many"?75:2},(_,i)=>id(1000+i))].sort();
const receiptCalls=[];let announcementCalls=0,faults=0;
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
    return send(!name.endsWith(".manage") && !(denied && name==="announcements.view"));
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
   if(table==="announcements"){
    if(mode==="mark"&&url.searchParams.get("select")!=="id,publish_at,expires_at"){
     return visible(usable.map(x=>({...x,title:"Fictional notice "+x.id.slice(-1),body:"Fixture content",category:"general",active:true,audience:"all",feature_on_home:false})));
    }
    assert.equal(url.searchParams.get("select"),"id,publish_at,expires_at");
    announcementCalls++;
    return visible(usable);
   }
   if(table==="announcement_reads"){
    if(mode==="mark"&&method==="POST"){
     const body=req.postDataJSON();assert.deepEqual(body,{announcement_id:live.id,staff_key:actor.agent_key});
     receipts.push(live.id);receipts.sort();return route.fulfill({status:201,headers:cors});
    }
    if(mode==="mark"&&url.searchParams.get("select")==="announcement_id,staff_key"){
     return visible(receipts.map(announcement_id=>({announcement_id,staff_key:actor.agent_key})));
    }
    assert.equal(method,"GET");assert.equal(url.searchParams.get("staff_key"),"eq."+actor.agent_key);
    assert.equal(url.searchParams.get("select"),"announcement_id");
    assert.equal(url.searchParams.get("order"),"announcement_id.asc");
    assert.ok(req.headers().prefer.includes("count=exact"));
    const raw=url.searchParams.get("announcement_id");
    const filter=raw?raw.slice(4,-1).split(","):null;
    if(filter)assert.deepEqual(filter,[...usable.map(x=>x.id)].sort());
    const matched=filter?receipts.filter(x=>filter.includes(x)):receipts;
    const offset=Number(url.searchParams.get("offset")||0);
    const limit=Number(url.searchParams.get("limit")||250);
    const page=matched.slice(offset,offset+Math.min(limit,mode==="capped"?1:limit)).map(announcement_id=>({announcement_id}));
    if(mode==="broken"&&offset===0){faults++;page.splice(0,page.length);return send(page,200,{"content-range":"*/2"});}
    if(mode==="foreign"){faults++;return send([{announcement_id:id(999999)}],200,{"content-range":"0-0/1"});}
    receiptCalls.push({offset,rows:page.length,bytes:Buffer.byteLength(JSON.stringify(page)),filter:filter?.length??null});
    return send(page,200,{"content-range":(page.length?offset+"-"+(offset+page.length-1):"*")+"/"+matched.length});
   }
   if(method==="GET"||method==="HEAD")return visible([]);
   blocked.push([method,table]);return send({message:"Fixture blocks writes"},405);
  });
  const page=await ctx.newPage();await page.clock.install({time:instant});
  await page.goto(new URL("/dashboard/default",app).href,{timeout:90000});
  const bell=page.getByRole("link",{name:/^Company News/});
  if(denied){
   await expect(page.getByRole("navigation",{name:"Palmstead shortcuts"})).toBeVisible({timeout:45000});
   await expect(bell).toHaveCount(0);
   assert.equal(receiptCalls.length,0);
   console.log(JSON.stringify({mode,denied:true,receiptCalls}));
   return;
  }
  await expect(bell).toBeVisible({timeout:45000});
  await expect.poll(()=>announcementCalls).toBeGreaterThan(0);
  if(mode==="empty"){
   await page.waitForTimeout(800);
   assert.equal(receiptCalls.length,0);
   await expect(bell).toHaveAttribute("aria-label","Company News");
  }else if(mode==="broken"||mode==="foreign"){
   await expect.poll(()=>faults).toBeGreaterThan(0);
   await page.waitForTimeout(11000);
   await expect(bell).toHaveAttribute("aria-label","Company News");
  }else{
   await expect(bell).toHaveAttribute("aria-label","Company News, 1 unread",{timeout:45000});
   const first=receiptCalls.slice();
   console.log(JSON.stringify({mode,actor:actor.role,initial:first,rows:first.reduce((n,x)=>n+x.rows,0),bytes:first.reduce((n,x)=>n+x.bytes,0)}));
   if(mode==="large"){
    if(process.env.PALMSTEAD_BADGE_EXPECT_SCOPED==="1")assert.equal(first.length,1);
    else assert.equal(first.length,5);
   }
   if(mode==="typical")assert.equal(first.length,1);
   if(mode==="many"){assert.equal(first.length,1);assert.equal(first[0].filter,null);}
   if(mode==="capped"){assert.equal(first.length,2);assert.equal(first[1].offset,1);}
   if(process.env.PALMSTEAD_BADGE_EXPECT_SCOPED==="1"&&mode!=="many")assert.ok(first.every(x=>x.filter===usable.length));
   if(mode==="mark"){
    await bell.click();
    await expect(page.getByText("Fictional notice 1",{exact:true})).toBeVisible({timeout:45000});
    await page.locator("#announcement-"+live.id).getByRole("button",{name:"Mark as read"}).click();
    await expect(bell).toHaveAttribute("aria-label","Company News",{timeout:45000});
    assert.ok(receiptCalls.length>first.length);
    assert.ok(receipts.includes(live.id));
   }
   if(manager && mode==="large"){
    // Scheduled read item must not count at its publication; unread item must.
    await page.clock.pauseAt(new Date(+instant+65000));
    await expect(bell).toHaveAttribute("aria-label","Company News, 1 unread");
    await page.clock.fastForward(60_000);
    await expect(bell).toHaveAttribute("aria-label","Company News, 2 unread");
    await page.clock.fastForward(60_000);
    await expect(bell).toHaveAttribute("aria-label","Company News, 1 unread");
    assert.equal(receiptCalls.length,first.length);
   }
  }
  console.log(JSON.stringify({mode,result:"pass",receiptCalls,announcementCalls,faults,blocked:[...new Set(blocked.map(x=>x.join(" ")))]}));
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
