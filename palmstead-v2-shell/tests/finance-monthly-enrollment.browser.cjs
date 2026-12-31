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
const schedule=(n,l,status,created_at)=>({id:id(n),lead_id:l.id,status,created_at,plan_months:6,first_payment_date:"2026-12-31",sms_reminders_enabled:false,sms_consent_phone:null,leads:{name:l.name,agent_key:l.agent_key,contact:l.contact},finance_monthly_payment_installments:Array.from({length:6},(_,i)=>({id:id(n*10+i+30000),installment_no:i+1,due_date:"2027-01-01",due_amount:5000,paid_amount:i===0?5000:0,status:i===0?"paid":"scheduled",reconciliation_hold:false,reconciliation_hold_reason:null})),finance_monthly_payment_reminder_outbox:Array.from({length:30},(_,i)=>({id:id(n*100+i+60000),status:i===29?"accepted":"queued",created_at:"2026-12-31T00:"+String(i).padStart(2,"0")+":00Z"}))});
const oldSchedule=schedule(21,oldLead,"active","2026-01-01T00:00:00Z");
const reviewSchedule=schedule(22,leadC,"review_required","2026-12-31T00:00:00Z");
const oldReview=schedule(23,leadC,"superseded","2026-01-02T00:00:00Z");
reviewSchedule.finance_monthly_payment_installments.pop();
const schedules=[oldSchedule,reviewSchedule,oldReview,...Array.from({length:300},(_,i)=>schedule(2000+i,leads[3+i],"active","2026-12-30T00:00:00Z"))];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try{
 for(const actor of actors){
  const manager=actor.role==="manager",calls=[],mutations=[],unexpected=[];
  let failReview=false, failRegisterAfter=-1;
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
    if(table==="finance_monthly_payment_schedules"&&sp.has("finance_monthly_payment_installments.limit")){
      if(failRegisterAfter===0)return send({message:"Fixture page unavailable"},400);
      if(failRegisterAfter>0)failRegisterAfter--;
    }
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
    if(table==="finance_monthly_payment_schedules"&&sp.has("or")){
      const match=sp.get("or").match(/^\(created_at\.lt\.([^,]+),and\(created_at\.eq\.([^,]+),id\.gt\.([^)]*)\)\)$/);
      assert.ok(match,sp.get("or"));assert.equal(match[1],match[2]);
      rows=rows.filter(r=>Date.parse(r.created_at)<Date.parse(match[1])||(Date.parse(r.created_at)===Date.parse(match[1])&&r.id>match[3]));
    }
    const count=rows.length,limit=Number(sp.get("limit")??1000);
    rows=rows.slice(0,Math.min(limit,table==="finance_monthly_payment_schedules"&&sp.has("finance_monthly_payment_installments.limit")?17:1000));
    if(table==="finance_monthly_payment_schedules"&&sp.has("finance_monthly_payment_installments.limit")){
      const projected=sp.get("select");
      assert.equal(sp.get("finance_monthly_payment_installments.limit"),"12");
      if(manager){
       assert.equal(sp.get("finance_monthly_payment_reminder_outbox.limit"),"1");
       assert.equal(sp.get("finance_monthly_payment_reminder_outbox.order"),"created_at.desc,id.asc");
      }else {assert.ok(!projected.includes("finance_monthly_payment_reminder_outbox"));assert.ok(!projected.includes("sms_consent_phone"));assert.ok(!projected.includes("contact"));}
      rows=rows.map(r=>{const copy={...r};if(manager)copy.finance_monthly_payment_reminder_outbox=[...r.finance_monthly_payment_reminder_outbox].sort((a,b)=>b.created_at.localeCompare(a.created_at)||a.id.localeCompare(b.id)).slice(0,1).map(x=>({status:x.status}));else {delete copy.finance_monthly_payment_reminder_outbox;delete copy.sms_consent_phone;copy.leads={name:r.leads.name,agent_key:r.leads.agent_key};}return copy});
    }
    calls.push([table,sp.toString(),rows.length]);
    if(method==="HEAD")return route.fulfill({status:200,headers:{...cors,"content-range":(count?"0-"+(count-1):"*")+"/"+count}});
    return send(object?rows[0]??null:rows,200,{"content-range":(rows.length?"0-"+(rows.length-1):"*")+"/"+count});
  });
  const page=await context.newPage();await page.clock.setFixedTime(instant);
  await page.goto(new URL("/dashboard/finance?tab=installments",app).toString(),{timeout:90000});
  await expect(page.getByText("Monthly instalments",{exact:true})).toBeVisible({timeout:45000});
  if(!manager){await expect(page.getByText(/Page 1 · 50 shown/)).toBeVisible();await expect(page.getByRole("button",{name:"Add schedule"})).toHaveCount(0);assert.equal(calls.filter(c=>c[0]==="leads"&&c[1].includes("payment_plan=in")).length,0);await context.close();continue;}
  await expect(page.getByText(/Page 1 · 50 shown · 253 older/)).toBeVisible();
  await expect(page.getByText("Accepted by provider").first()).toBeVisible();
  await expect(page.getByText("1 / 6 paid").first()).toBeVisible();
  const incomplete=page.getByRole("row").filter({hasText:leadC.name});
  await expect(incomplete.getByText("Instalment details unavailable",{exact:true})).toBeVisible();
  await expect(incomplete.getByText("Progress unavailable",{exact:true})).toBeVisible();
  await expect(incomplete.getByRole("button",{name:"Hold reminders"})).toHaveCount(0);
  failRegisterAfter=1;
  await page.getByRole("button",{name:"Older",exact:true}).click();
  await expect(page.getByText(/Monthly schedules could not be loaded/)).toBeVisible({timeout:20000});
  await expect(page.getByRole("row")).toHaveCount(0);
  failRegisterAfter=-1;await page.getByRole("button",{name:"Retry",exact:true}).click();
  await expect(page.getByText(/Page 2 · 50 shown/)).toBeVisible({timeout:20000});
  for(let i=3;i<=7;i++){
    await page.getByRole("button",{name:"Older",exact:true}).click();
    await expect(page.getByText(new RegExp("Page "+i+" ·"))).toBeVisible({timeout:20000});
  }
  await expect(page.getByText(oldLead.name,{exact:true})).toBeVisible();
  await expect(page.getByRole("button",{name:"Older",exact:true})).toBeDisabled();
  await page.getByRole("button",{name:"Previous",exact:true}).click();
  await expect(page.getByText(/Page 6 ·/)).toBeVisible();
  await page.getByRole("combobox",{name:"Schedule status"}).click();
  await page.getByRole("option",{name:"Needs review",exact:true}).click();
  await expect(page.getByText(/Page 1 · 1 shown · 0 older/)).toBeVisible();
  await expect(page.getByText(leadC.name,{exact:true})).toBeVisible();
  await page.getByRole("combobox",{name:"Schedule status"}).click();
  await page.getByRole("option",{name:"All schedules",exact:true}).click();
  await expect(page.getByText(/Page 1 · 50 shown/)).toBeVisible();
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
  await page.getByRole("button",{name:"Back to register"}).click();
  await open();await select("A Fictional buyer");await expect(cb).toBeEnabled();await cb.click();await expect(consent).not.toBeChecked();
  await save.click();await expect(dlg).toHaveCount(0);
  assert.deepEqual(mutations,[{p_lead_id:leadA.id,p_sms_consent:false}]);
  assert.ok(calls.some(c=>c[0]==="finance_monthly_payment_schedules"&&c[1].includes("id=eq."+oldSchedule.id)));
  assert.ok(calls.some(c=>c[0]==="leads"&&c[1].includes("name=ilike")));
  assert.deepEqual(unexpected,[]);
  console.log("Management: 303 schedules, cap 17, all 7 pages, exact latest delivery, status filter, 506 candidates, existing enrollment safeguards, one fictional RPC without SMS");
  await context.close();
 }
 console.log("Staff: no enrollment or candidate requests");
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
