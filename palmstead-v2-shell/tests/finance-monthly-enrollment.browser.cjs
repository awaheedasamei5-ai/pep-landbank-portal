// Actual Accounting Monthly Plans journey; only fictional, intercepted loopback data.
const assert=require("node:assert/strict");
const {chromium,expect}=require("@playwright/test");
const app=new URL(process.env.PALMSTEAD_REPORT_APP||"http://127.0.0.1:21770");
const api=new URL(process.env.PALMSTEAD_REPORT_API||"http://127.0.0.1:21771");
assert.equal(app.hostname,"127.0.0.1");assert.equal(api.hostname,"127.0.0.1");assert.notEqual(app.origin,api.origin);
const instant=new Date("2026-12-31T20:00:00Z");
const id=n=>"ff101010-1234-4abc-8010-"+String(n).padStart(12,"0");
const actors=[{id:id(1),agent_key:"fixture-manager",name:"Fictional Manager",role:"manager",active:true,email:"manager@example.test"},{id:id(2),agent_key:"fixture-staff",name:"Fictional Staff",role:"agent",active:true,email:"staff@example.test"}];
const mkLead=(n,name)=>({id:id(n),name,contact:"0200000001",agent_key:"fixture-staff",payment_plan:"6 Months",grand_total:40000,net_total:40000,deposit_target:12000,amt_paid:12000,balance:28000,deleted_at:null});
const leadA=mkLead(10,"A Fictional buyer"),leadB=mkLead(11,"B Fictional buyer"),leadC=mkLead(12,"C Fictional review"),oldLead=mkLead(13,"Z Fictional historic");
const leads=[leadA,leadB,leadC,...Array.from({length:502},(_,i)=>mkLead(1000+i,"M Fictional "+String(i).padStart(4,"0"))),oldLead];
const payment=(lead,n)=>({lead_id:lead.id,id:id(n),status:"approved",payment_date:"2026-12-31"});
const payments=[payment(leadA,100),payment(leadB,101),payment(leadC,102),payment(oldLead,103)];
const schedule=(n,l,status,created_at)=>({id:id(n),lead_id:l.id,status,created_at,plan_months:6,first_payment_date:"2026-12-31",sms_reminders_enabled:false,sms_consent_phone:null,leads:{name:l.name,agent_key:l.agent_key,contact:l.contact},finance_monthly_payment_installments:[],finance_monthly_payment_reminder_outbox:[]});
const oldSchedule=schedule(21,oldLead,"active","2026-01-01T00:00:00Z");
const reviewSchedule=schedule(22,leadC,"review_required","2026-12-31T00:00:00Z");
const oldReview=schedule(23,leadC,"superseded","2026-01-02T00:00:00Z");
const schedules=[oldSchedule,reviewSchedule,oldReview,...Array.from({length:300},(_,i)=>schedule(2000+i,leads[3+i],"active","2026-12-30T00:00:00Z"))];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try{
 for(const actor of actors){
  const manager=actor.role==="manager",calls=[],mutations=[],unexpected=[];
  let failReview=false;
  const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:manager?"Africa/Accra":"Pacific/Auckland",reducedMotion:"reduce",serviceWorkers:"block"});
  const expires=Math.floor(+instant/1000)+3600,token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
  const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
  await context.addInitScript(({session})=>localStorage.setItem("sb-127-auth-token",JSON.stringify(session)),{session});
  await context.routeWebSocket(url=>url.origin===api.origin.replace("http:","ws:"),socket=>socket.onMessage(message=>{
    let frame;try{frame=JSON.parse(String(message));}catch{return;}
    if(!Array.isArray(frame))return;
    const [join,ref,topic,event,payload]=frame;
    if(event==="phx_join")socket.send(JSON.stringify([join,ref,topic,"phx_reply",{status:"ok",response:{postgres_changes:(payload?.config?.postgres_changes??[]).map((filter,index)=>({...filter,id:index+1}))}}]));
    else if(event==="heartbeat"||event==="phx_leave")socket.send(JSON.stringify([join,ref,topic,"phx_reply",{status:"ok",response:{}}]));
  }));
  await context.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method();
    if(url.origin===app.origin)return ["GET","HEAD"].includes(method)?route.continue():route.abort();
    if(url.origin!==api.origin)return route.abort();
    const cors={"access-control-allow-origin":app.origin,"access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,PATCH,OPTIONS","access-control-expose-headers":"content-range"};
    if(method==="OPTIONS")return route.fulfill({status:204,headers:cors});
    const send=(json,status=200,headers={})=>route.fulfill({json,status,headers:{...cors,...headers}});
    const table=url.pathname.split("/").at(-1),sp=url.searchParams,object=(req.headers().accept||"").includes("vnd.pgrst.object");
    if(url.pathname==="/auth/v1/user")return send(session.user);
    if(table==="has_permission")return send(true);
    if(table==="profiles"&&method==="PATCH")return route.fulfill({status:204,headers:cors});
    if(table==="profiles")return send(object?actor:[actor]);
    if(table==="create_finance_monthly_payment_schedule"&&method==="POST"){
      assert.equal(manager,true); const body=req.postDataJSON();mutations.push(body);return send(id(99));
    }
    if(method!=="GET"&&method!=="HEAD"){unexpected.push([method,table]);return send({message:"Fixture blocks writes"},405);}
    if(table==="app_config"&&object)return send({quote_company_name:"Fictional company"});
    if(table==="finance_monthly_payment_schedules"&&sp.has("lead_id")&&failReview)return send({message:"Fixture review unavailable"},400);
    const facts={leads,finance_monthly_payment_schedules:schedules,payments};
    let rows=[...(facts[table]??[])];
    for(const [key,val] of sp){
      if(val.startsWith("eq."))rows=rows.filter(r=>String(r[key])===val.slice(3));
      if(val==="is.null")rows=rows.filter(r=>r[key]==null);
      if(val.startsWith("in.("))rows=rows.filter(r=>val.slice(4,-1).split(",").includes(String(r[key])));
      if(val.startsWith("ilike."))rows=rows.filter(r=>String(r[key]).toLowerCase().includes(val.slice(6).replaceAll("%","").toLowerCase()));
    }
    const orders=(sp.get("order")??"").split(",").filter(Boolean).map(x=>x.split("."));
    rows.sort((a,b)=>{for(const [k,style] of orders){if(a[k]!==b[k])return (a[k]<b[k]?-1:1)*(style==="desc"?-1:1);}return 0});
    const count=rows.length,limit=Number(sp.get("limit")??1000);rows=rows.slice(0,Math.min(limit,1000));
    calls.push([table,sp.toString(),rows.length]);
    if(method==="HEAD")return route.fulfill({status:200,headers:{...cors,"content-range":(count?"0-"+(count-1):"*")+"/"+count}});
    return send(object?rows[0]??null:rows,200,{"content-range":(rows.length?"0-"+(rows.length-1):"*")+"/"+count});
  });
  const page=await context.newPage();await page.clock.setFixedTime(instant);
  await page.goto(new URL("/dashboard/finance?tab=installments",app).toString(),{timeout:90000});
  await expect(page.getByText("Monthly instalments",{exact:true})).toBeVisible({timeout:45000});
  if(!manager){await expect(page.getByRole("button",{name:"Add schedule"})).toHaveCount(0);assert.equal(calls.filter(c=>c[0]==="leads"&&c[1].includes("payment_plan=in")).length,0);await context.close();continue;}
  await expect(page.getByText(/Latest 300 contract-based schedules/)).toBeVisible();
  await expect(page.getByText(oldLead.name,{exact:true})).toHaveCount(0);
  const open=()=>page.getByRole("button",{name:"Add schedule"}).click();
  const dlg=page.getByRole("dialog");
  const save=dlg.getByRole("button",{name:"Save schedule"});
  const cb=dlg.getByRole("checkbox",{name:/I checked this schedule/});
  const consent=dlg.getByRole("checkbox",{name:/The client has agreed/});
  const select=async text=>{await dlg.getByRole("combobox").click();await page.getByRole("option",{name:new RegExp(text)}).click();};
  await open();
  await select("A Fictional buyer");
  await expect(cb).toBeEnabled();await cb.click();await consent.click();await expect(save).toBeEnabled();
  await select("B Fictional buyer");
  await expect(cb).toBeEnabled();await expect(cb).not.toBeChecked();await expect(consent).not.toBeChecked();await expect(save).toBeDisabled();
  await cb.click();await consent.click();await expect(save).toBeEnabled();
  // Changed phone after review must require new review rather than carrying consent.
  leadB.contact="0200000002";await save.click();
  await expect(dlg.getByText(/details changed/)).toBeVisible();assert.equal(mutations.length,0);
  await expect(cb).toBeEnabled();await expect(cb).not.toBeChecked();await expect(consent).not.toBeChecked();
  // Lookup error is fail-closed; explicit retry works.
  failReview=true;await select("C Fictional review");
  await expect(dlg.getByText(/Could not verify this client/)).toBeVisible({timeout:20000});await expect(save).toBeDisabled();
  failReview=false;await dlg.getByRole("button",{name:"Retry",exact:true}).click();
  await expect(dlg.getByText(/Prior schedule needs Management review/)).toBeVisible();await expect(cb).toBeEnabled();await expect(save).toBeDisabled();
  await cb.click(); reviewSchedule.status="active"; await save.click();
  await expect(dlg.getByText(/already has an active or paused/)).toBeVisible({timeout:20000});assert.equal(mutations.length,0);await expect(save).toBeDisabled();
  // Search finds a client beyond the first 500, whose schedule is older than the latest 300.
  await dlg.getByLabel("Search client name").fill("Z Fictional historic");await dlg.getByRole("button",{name:"Search",exact:true}).click();
  await select("Z Fictional historic");await expect(dlg.getByText(/already has an active or paused/)).toBeVisible();await expect(save).toBeDisabled();
  await dlg.getByRole("button",{name:"View existing schedule"}).click();
  await expect(page.getByText("Selected existing schedule",{exact:true})).toBeVisible();
  await expect(page.getByText(oldLead.name,{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Back to recent schedules"}).click();
  await open();await select("A Fictional buyer");await expect(cb).toBeEnabled();await cb.click();await expect(consent).not.toBeChecked();
  await save.click();await expect(dlg).toHaveCount(0);
  assert.deepEqual(mutations,[{p_lead_id:leadA.id,p_sms_consent:false}]);
  assert.ok(calls.some(c=>c[0]==="finance_monthly_payment_schedules"&&c[1].includes("id=eq."+oldSchedule.id)));
  assert.ok(calls.some(c=>c[0]==="leads"&&c[1].includes("name=ilike")));
  assert.deepEqual(unexpected,[]);
  console.log("Management: 303 schedules, 506 candidates, exact older plan, review-required, cross-client consent, stale phone, lookup retry, one fictional RPC without SMS");
  await context.close();
 }
 console.log("Staff: no enrollment or candidate requests");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
