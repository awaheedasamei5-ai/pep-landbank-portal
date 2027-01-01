// Saved leave plan letter review: local fictional Staff only; no external writes.
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const app = new URL(process.env.PALMSTEAD_LEAVE_APP || "http://127.0.0.1:21980");
const api = new URL(process.env.PALMSTEAD_LEAVE_API || "http://127.0.0.1:21981");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const id = n => "ff201010-1234-4abc-8010-" + String(n).padStart(12,"0");
const actor = {id:id(2),agent_key:"fixture-staff",name:"Fictional staff",role:"agent",active:true,email:"staff@example.test"};
const oldDates=["2027-01-12","2027-01-13"], newDates=["2027-01-19","2027-01-20"];
const original="Date: 1 January 2027\n\nI am writing to formally request a leave of absence for 2 days in 2027. I have made arrangements.\n\nThe specific date(s) requested are:\n- 12 January 2027\n- 13 January 2027\n\nHandover: retain this exact instruction.\n\nThank you";
const row={id:id(10),agent_key:actor.agent_key,agent_name:actor.name,dates:oldDates,status:"planned",year:2027,created_at:"2027-01-01T00:00:00Z",days_count:2,letter_text:original,deduct_quota:true,request_no:"FIXTURE-10"};
const holidays=[];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try {
  for(const timezoneId of ["Africa/Accra","Pacific/Auckland"]) {
   const instant=new Date("2027-01-01T10:00:00Z");
   const context=await browser.newContext({viewport:{width:390,height:880},timezoneId,reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
   const expires=Math.floor(+instant/1000)+172800;
   const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
   const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({actor,session})=>{
    localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
    localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{actor,session});
   const reads=[],unexpected=[],availability=[],draftWrites=[]; let current={...row}, stale=false, failWrite=false;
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
    if(table==="leave_requests"&&method==="PATCH"){
      const query=url.searchParams,payload=req.postDataJSON();draftWrites.push(payload);
      assert.equal(query.get("id"),"eq."+row.id);assert.equal(query.get("status"),"eq.planned");assert.equal(query.get("agent_key"),"eq."+actor.agent_key);assert.equal(query.get("dates"),"eq."+JSON.stringify(oldDates));
      assert.deepEqual(payload.dates,newDates);assert.equal(payload.year,2027);assert.equal(payload.days_count,2);assert.match(payload.letter_text,/Handover: retain this exact instruction/);assert.match(payload.letter_text,/- 19 January 2027\n- 20 January 2027/);assert.doesNotMatch(payload.letter_text,/- 12 January 2027|- 13 January 2027/);
      if(failWrite)return send({message:"Fixture save rejected"},400);
      current={...current,...payload};return send(current);
    }
    if(method!=="GET"){unexpected.push([method,table]);return send({message:"Fixture blocks writes"},405);}
    if(table==="leave_holidays")return visible(holidays);
    if(table!=="leave_requests")return visible([]);
    const q=url.searchParams; const exact=q.get("id");
    if(exact){assert.equal(exact,"eq."+row.id);return visible([stale?{...current,letter_text:"Changed by a second session"}:current]);}
    return visible([current]);
   });
   const page=await context.newPage();
   await page.clock.setFixedTime(instant);
   const go=async path=>page.goto(new URL(path,app).toString(),{timeout:90000});
   const detail="/dashboard/leave/requests/"+row.id;
   await go(detail);
   await page.getByRole("link",{name:"Edit dates",exact:true}).click();
   await expect(page.getByText("No date changes. Your saved letter will remain untouched.")).toBeVisible({timeout:30000});
   const save=page.getByRole("button",{name:"Save changes",exact:true});
   await save.click();await expect(page).toHaveURL(new RegExp(detail+"$"));assert.deepEqual(draftWrites,[]);
   const edit=async()=>{await page.getByRole("link",{name:"Edit dates",exact:true}).click();await expect(page.getByText("Edit planned dates",{exact:true})).toBeVisible({timeout:30000});};
   const choose=async()=>{for(const d of [...oldDates,...newDates])await page.locator('[data-date="'+d+'"]').click();};
   await edit();await choose();
   const letter=page.getByRole("textbox",{name:"Updated leave letter"});
   const review=page.getByRole("checkbox",{name:"I have checked the dates, day count and letter wording."});
   await expect(letter).toHaveValue(/Handover: retain this exact instruction/);await expect(letter).toHaveValue(/19 January 2027\n- 20 January 2027/);
   await expect(save).toBeDisabled();await review.check();await expect(save).toBeEnabled();
   await page.getByRole("link",{name:"Back",exact:true}).click();await expect(page).toHaveURL(new RegExp(detail+"$"));assert.deepEqual(draftWrites,[]);
   await edit();await choose();await review.check();
   stale=true;await save.click();await expect(page.getByRole("alert").filter({hasText:"The saved plan changed"})).toBeVisible({timeout:30000});assert.deepEqual(draftWrites,[]);stale=false;
   await letter.fill((await letter.inputValue())+"\nExtra reviewed note.");await expect(review).not.toBeChecked();await review.check();
   failWrite=true;await save.click();await expect(page.getByRole("alert").filter({hasText:"Fixture save rejected"})).toBeVisible({timeout:30000});assert.equal(draftWrites.length,1);await expect(letter).toHaveValue(/Extra reviewed note/);assert.deepEqual(current.dates,oldDates);
   failWrite=false;await save.click();await expect(page).toHaveURL(new RegExp(detail+"$"),{timeout:30000});assert.equal(draftWrites.length,2);assert.deepEqual(draftWrites[0],draftWrites[1]);assert.deepEqual(current.dates,newDates);assert.deepEqual(unexpected,[]);
   console.log("PASS",timezoneId,"actual detail→edit, unchanged and cancel no writes, custom text kept, stale read blocked, failed save retains exact reviewed text, retry exact dates and letter");
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
