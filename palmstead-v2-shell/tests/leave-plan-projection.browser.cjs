// Actual local Next leave routes; all data, auth and closure responses fictional.
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const { execFileSync } = require("node:child_process");
const app = new URL(process.env.PALMSTEAD_LEAVE_APP || "http://127.0.0.1:21980");
const api = new URL(process.env.PALMSTEAD_LEAVE_API || "http://127.0.0.1:21981");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const instant = new Date("2027-01-01T00:05:00Z");
const id = n => "ff201010-1234-4abc-8010-" + String(n).padStart(12,"0");
const actors = [{id:id(1),agent_key:"fixture-manager",name:"Fictional manager",role:"manager",active:true,email:"manager@example.test"},{id:id(2),agent_key:"fixture-staff",name:"Fictional staff",role:"agent",active:true,email:"staff@example.test"}];
const make = (i,owner,name,dates,status="approved",more={}) => ({id:id(i),agent_key:owner,agent_name:name,dates,status,year:2026,created_at:"2026-12-01T00:00:00Z",is_emergency:false,days_count:dates.length,letter_text:"Fictional private letter ".repeat(30),...more});
const rows = [
  make(10,actors[0].agent_key,actors[0].name,["2027-01-04"]),
  make(11,actors[0].agent_key,actors[0].name,["2026-12-31","2027-01-05"],"planned"),
  make(12,actors[0].agent_key,actors[0].name,["2027-01-06"],"pending"),
  make(13,actors[1].agent_key,actors[1].name,["2027-01-07"]),
  make(14,actors[1].agent_key,actors[1].name,["2027-01-08"],"planned",{year:2027}),
  make(15,actors[0].agent_key,"Emergency hidden",["2027-01-11"],"approved",{is_emergency:true}),
  make(16,actors[1].agent_key,"Declined hidden",["2027-01-12"],"declined"),
  ...Array.from({length: 265},(_,i)=>make(100+i,"fixture-other","Historical decoy",["2025-01-02"],"approved",{year:2025})),
];
const holidays=[{id:id(30),holiday_date:"2027-01-06",name:"Fictional closure",is_recurring_eid:false}];
const fields="id,agent_key,agent_name,dates,status,is_emergency";
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try {
  for(const actor of actors) {
   const manager=actor.role==="manager";
   const context=await browser.newContext({viewport:{width:390,height:880},timezoneId:manager?"America/Los_Angeles":"Pacific/Auckland",reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
   const expires=Math.floor(+instant/1000)+3600;
   const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
   const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({actor,session})=>{
    localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
    localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{actor,session});
   const reads=[],unexpected=[];
   let failTeamPage=false;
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
    if(table==="profiles")return visible(url.searchParams.has("id")?[actor]:actors);
    if(method!=="GET"){unexpected.push([method,table]);return send({message:"Fixture blocks writes"},405);}
    if(table==="leave_holidays"){reads.push({table});return visible(holidays);}
    if(table!=="leave_requests")return visible([]);
    const q=url.searchParams,select=q.get("select"),owner=q.get("agent_key")?.slice(3),status=q.get("status")?.slice(4,-1).split(","),offset=Number(q.get("offset")||0),limit=Number(q.get("limit")||250);
    let matching=rows.filter(r=>(manager||r.agent_key===actor.agent_key)&&(!owner||r.agent_key===owner)&&(!status||status.includes(r.status))&&(q.get("is_emergency")!=="eq.false"||!r.is_emergency));
    let list=matching.slice(offset,offset+Math.min(limit,137));
    if(select!=="*")list=list.map(r=>Object.fromEntries(select.split(",").map(k=>[k,r[k]])));
    reads.push({table,select,owner,status,offset,count:list.length,bytes:Buffer.byteLength(JSON.stringify(list))});
    if(failTeamPage&&select===fields&&!owner&&offset>0)return send([],200,{"content-range":"*/"+matching.length});
    return send(list,200,{"content-range":(list.length?offset+"-"+(offset+list.length-1):"*")+"/"+matching.length});
   });
   const page=await context.newPage();
   await page.clock.setFixedTime(instant);
   await page.goto(new URL("/dashboard/leave/plan?year=2027",app).toString(),{timeout:90000});
   const personal=page.getByRole("button",{name:"Download my plan PDF",exact:true});
   await expect(personal).toBeVisible({timeout:50000});
   await expect(page.getByText("Loading planned leave…",{exact:true})).toHaveCount(0,{timeout:30000});
   const download=async(button,filename)=>{
    const promise=page.waitForEvent("download",{timeout:45000}); await button.click(); const file=await promise;
    assert.equal(file.suggestedFilename(),filename);
    return execFileSync("pdftotext",["-layout",await file.path(),"-"],{encoding:"utf8"});
   };
   let start=reads.length;
   const pdf=await download(personal,"palmstead-my-leave-plan-2027.pdf");
   const personalReads=reads.slice(start).filter(r=>r.select===fields);
   assert.equal(personalReads.length,1);
   assert.equal(personalReads[0].owner,actor.agent_key);
   assert.ok(reads.slice(start).some(r=>r.table==="leave_holidays"));
   assert.match(pdf,/My annual leave plan/);
   assert.doesNotMatch(pdf,/Historical decoy|Emergency hidden|Declined hidden|Fictional private letter/);
   if(manager){
    assert.match(pdf,/Start date passed/); assert.match(pdf,/Dates need review/);
    assert.doesNotMatch(pdf,/Fictional staff/);
    await page.goto(new URL("/dashboard/leave/management",app).toString(),{timeout:90000});
    const team=page.getByRole("button",{name:"Download team plan PDF",exact:true});
    await expect(team).toBeVisible({timeout:50000});
    start=reads.length;
    const teamPdf=await download(team,"palmstead-team-leave-plan-2027.pdf");
    const teamReads=reads.slice(start).filter(r=>r.select===fields);
    assert.deepEqual(teamReads.map(r=>r.offset),[0,137]);
    assert.ok(teamReads.every(r=>!r.owner));
    assert.match(teamPdf,/Fictional manager/); assert.match(teamPdf,/Fictional staff/);
    assert.doesNotMatch(teamPdf,/Historical decoy|Emergency hidden|Declined hidden|Start date passed|Dates need review/);
    failTeamPage=true;
    let unwanted=0; const onDownload=()=>unwanted++; page.on("download",onDownload);
    await team.click();
    await expect(page.getByRole("alert").filter({hasText:"Could not verify or download the leave plan"})).toBeVisible({timeout:30000});
    assert.equal(unwanted,0);
    failTeamPage=false;
    assert.equal(await download(team,"palmstead-team-leave-plan-2027.pdf"),teamPdf);
    page.off("download",onDownload);
    console.log("PASS manager team pages",teamReads.map(r=>r.count),"failed page no download; retry exact text");
   }else{
    assert.match(pdf,/Fictional staff/); assert.doesNotMatch(pdf,/Fictional manager/);
    await page.goto(new URL("/dashboard/leave/management",app).toString(),{timeout:90000});
    await expect(page.getByRole("button",{name:"Download team plan PDF",exact:true})).toHaveCount(0);
   }
   assert.deepEqual(unexpected,[]);
   console.log("PASS",actor.role,"personal projected",personalReads[0].count,"rows, bytes",personalReads[0].bytes,"390px");
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
