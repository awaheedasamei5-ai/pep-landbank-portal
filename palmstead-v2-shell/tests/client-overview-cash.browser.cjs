// Local Next route only; fictional session and REST, no network to a hosted service.
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const app = new URL(process.env.PALMSTEAD_CLIENT_APP || "http://127.0.0.1:22010");
const api = new URL(process.env.PALMSTEAD_CLIENT_API || "http://127.0.0.1:22011");
assert.equal(app.hostname,"127.0.0.1"); assert.equal(api.hostname,"127.0.0.1"); assert.notEqual(app.origin,api.origin);
const instant=new Date("2026-12-15T09:00:00Z");
const id=n=>"ff301010-1234-4abc-8010-"+String(n).padStart(12,"0");
const manager={id:id(1),agent_key:"fixture-manager",name:"Fictional Manager",role:"manager",active:true,email:"manager@example.test"};
const staff={id:id(2),agent_key:"fixture-staff",name:"Fictional Staff",role:"agent",active:true,email:"staff@example.test"};
const lead=(n,name,contact,paid,more={})=>({id:id(n),name,contact,agent_key:staff.agent_key,grand_total:40000,amt_paid:paid,date_added:"2026-12-05",plot_type:"Full Plot",stage:"2",no_plots:1,unit_price:40000,deleted_at:null,kyc:{email:"fictional@example.test"},...more});
const leads=[
  lead(100,"Fictional Buyer","024 000 0001",2234.57),
  lead(101,"Fictional Buyer","+233240000001",0),
  ...Array.from({length:139},(_,n)=>lead(200+n,"Other fixture "+String(n).padStart(3,"0"),"",0)),
  lead(999,"ZZ late page buyer","020 000 0009",0),
];
const payments=[
  ...Array.from({length:1000},(_,n)=>({id:id(2000+n),lead_id:leads[0].id,agent_key:staff.agent_key,client_name:"Fictional Buyer",amount:1,payment_date:"2026-11-05",payment_method:"Cash",status:"approved"})),
  {id:id(3000),lead_id:leads[0].id,agent_key:staff.agent_key,client_name:"Fictional Buyer",amount:1234.57,payment_date:"2026-12-05",payment_method:"Cash",status:"approved"},
  {id:id(3001),lead_id:leads[0].id,agent_key:staff.agent_key,client_name:"Pending fixture",amount:9999,payment_date:"2026-12-05",status:"pending"},
  {id:id(3002),lead_id:leads[0].id,agent_key:staff.agent_key,client_name:"Voided fixture",amount:9999,payment_date:"2026-12-05",status:"voided"},
  {id:id(3003),lead_id:id(55555),agent_key:staff.agent_key,client_name:"Unlinked decoy",amount:8888,payment_date:"2026-12-05",status:"approved"},
];
const events=[{id:id(4000),lead_id:leads[0].id,agent_key:staff.agent_key,client:"Fictional Buyer",action:"Call made",method:"Phone",created_at:"2026-12-05T08:00:00Z"}];
const visits=[{id:id(4001),lead_id:leads[0].id,agent_key:staff.agent_key,name:"Fictional Buyer",site:"Royal Palm",visit_date:"2026-11-10",attended:true,deleted_at:null}];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try{
  for(const actor of process.env.PALMSTEAD_CLIENT_STAFF_ONLY === "1" ? [staff] : [manager,staff]){
   const context=await browser.newContext({viewport:{width:390,height:880},timezoneId:"Africa/Accra",serviceWorkers:"block",reducedMotion:"reduce"});
   const expires=Math.floor(+instant/1000)+3600;
   const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
   const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({actor,session})=>{
    localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
    localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{actor,session});
   const reads=[],writes=[];
   let fault="none";
   // Simulated Postgres realtime frames trigger the existing invalidator.
   const sockets=[];
   await context.routeWebSocket(url=>url.origin===api.origin.replace("http:","ws:"), socket=>{
    socket.onMessage(message=>{
      let frame; try{frame=JSON.parse(message.toString())}catch{return;}
      if(!Array.isArray(frame))return;
      const [join,ref,topic,event,payload]=frame;
      if(event==="phx_join"){
        const changes=(payload?.config?.postgres_changes??[]).map((entry,i)=>({...entry,id:i+1}));
        sockets.push({socket,join:join??ref,topic,changes});
        socket.send(JSON.stringify([join,ref,topic,"phx_reply",{status:"ok",response:{postgres_changes:changes}}]));
      }else if(event==="heartbeat")socket.send(JSON.stringify([join,ref,topic,"phx_reply",{status:"ok",response:{}}]));
    });
   });
   function emitPayment(){
    for(const {socket,join,topic,changes} of sockets){
      const ids=changes.filter(c=>c.table==="payments").map(c=>c.id);
      if(ids.length)socket.send(JSON.stringify([join,null,topic,"postgres_changes",{ids,data:{schema:"public",table:"payments",type:"UPDATE",commit_timestamp:instant.toISOString(),columns:[{name:"id",type:"uuid"},{name:"lead_id",type:"uuid"},{name:"status",type:"text"}],record:{id:payments[1000].id,lead_id:leads[0].id,status:"approved"},old_record:{id:payments[1000].id,lead_id:leads[0].id,status:"approved"},errors:null}}]));
    }
   }
   await context.route("**/*",async route=>{
    const req=route.request(),url=new URL(req.url()),method=req.method();
    if(url.origin===app.origin)return ["GET","HEAD"].includes(method)?route.continue():route.abort();
    if(url.origin!==api.origin)return route.abort();
    const cors={"access-control-allow-origin":app.origin,"access-control-allow-headers":"*","access-control-allow-methods":"GET,POST,PATCH,OPTIONS","access-control-expose-headers":"content-range"};
    if(method==="OPTIONS")return route.fulfill({status:204,headers:cors});
    const send=(json,status=200,headers={})=>route.fulfill({json,status,headers:{...cors,...headers}});
    const table=url.pathname.split("/").at(-1);
    if(url.pathname==="/auth/v1/user")return send(session.user);
    if(table==="has_permission")return send(actor===manager);
    if(table==="profiles"&&method==="PATCH")return route.fulfill({status:204,headers:cors});
    if(method!=="GET"){writes.push([method,table]);return send({message:"Fixture blocks writes"},405);}
    const q=url.searchParams,select=q.get("select"),offset=Number(q.get("offset")??0),limit=Number(q.get("limit")??1000);
    const counted=(req.headers().prefer??"").includes("count=exact");
    const owner=q.get("agent_key"),leadId=q.get("lead_id"),status=q.get("status");
    const object=(req.headers().accept??"").includes("vnd.pgrst.object");
    const read={table,select,offset,owner,leadId,status,counted,order:q.get("order")}; reads.push(read);
    const source={leads,payments,activity_log:events,site_visits:visits,profiles:[manager,staff]}[table]??[];
    let visible=source.filter(r=>{
      if(table==="leads"&&actor!==manager&&r.agent_key!==actor.agent_key)return false;
      if(table==="profiles"&&q.has("id"))return r.id===actor.id;
      if(owner?.startsWith("eq.")&&r.agent_key!==owner.slice(3))return false;
      if(leadId?.startsWith("in.(")&&!leadId.slice(4,-1).split(",").includes(r.lead_id))return false;
      if(leadId?.startsWith("eq.")&&r.lead_id!==leadId.slice(3))return false;
      if(status?.startsWith("eq.")&&r.status!==status.slice(3))return false;
      if(q.get("deleted_at")==="is.null"&&r.deleted_at!=null)return false;
      return true;
    });
    if(table==="payments"&&status==="eq.approved"&&fault==="mismatch")visible=visible.filter(r=>r.id!==payments[1000].id);
    if(object)return send(visible[0]??(table==="app_config"?{}:null));
    const count=visible.length;
    if(table==="leads"&&counted&&fault==="register"&&offset>0)return send([],200,{"content-range":"*/"+count});
    if(table==="payments"&&status==="eq.approved"&&fault==="first")return send({message:"Fictional read failure"},400);
    if(table==="payments"&&status==="eq.approved"&&fault==="partial"&&offset>0)return send([],200,{"content-range":"*/"+count});
    let part=visible.slice(offset,offset+Math.min(limit,137));
    if(select&&select!=="*"&&!select.includes("("))part=part.map(r=>Object.fromEntries(select.split(",").map(k=>[k,r[k]??null])));
    return send(part,200,{"content-range":(part.length?offset+"-"+(offset+part.length-1):"*")+"/"+(counted?count:"*")});
   });
   const page=await context.newPage();
   await page.clock.setFixedTime(instant);
   await page.goto(new URL("/dashboard/clients",app).toString(),{timeout:90000});
   if(actor===staff){
    await expect(page.getByRole("heading",{name:"Client Database is Management-only",exact:true})).toBeVisible({timeout:45000});
    assert.equal(reads.filter(r=>r.table==="payments"&&r.status==="eq.approved").length,0);
    console.log("PASS Staff route denied");
    await context.close();continue;
   }
   const cash=page.getByRole("button",{name:/Cash in — period/});
   await expect(cash).toBeVisible({timeout:45000});
   await expect(cash).toContainText("GHS 1,234.57",{timeout:45000});
   await expect(cash).toBeEnabled();
   const registerReads=reads.filter(r=>r.table==="leads"&&r.counted&&r.select==="*"&&r.order==="name.asc,id.asc");
   assert.deepEqual(registerReads.map(r=>r.offset),[0,137]);
   const cashReads=reads.filter(r=>r.table==="payments"&&r.status==="eq.approved");
   assert.equal(cashReads.filter(r=>r.leadId.includes(leads[0].id)).length,8);
   assert.ok(cashReads.every(r=>r.counted&&r.leadId?.startsWith("in.(")&&!r.select.includes("*")));
   await expect(page.getByRole("button",{name:/Clients with confirmed visit/})).toContainText("1");
   await expect(page.getByRole("button",{name:/Confirmed visits in period/})).toContainText("0");
   await cash.click();
   const dialog=page.getByRole("dialog");
   await expect(dialog).toContainText("GHS 1,234.57");
   await expect(dialog).toContainText("1 record");
   await expect(dialog).not.toContainText("Pending fixture");
   await page.keyboard.press("Escape");
   const search=page.getByPlaceholder("Search by name, phone or lead ID…");
   await search.fill("+233 24 000 0001");
   await expect(page.getByRole("button",{name:/Fictional Buyer.*2 deals/}).filter({visible:true})).toBeVisible();
   await search.fill("ZZ late page buyer");
   await expect(page.getByRole("button",{name:/ZZ late page buyer.*1 deal/}).filter({visible:true})).toBeVisible();
   await search.clear();
   const month=page.getByRole("combobox").nth(1);
   await month.click();await page.getByRole("option",{name:"Oct",exact:true}).click();
   await expect(cash).toContainText("GHS 0.00");
   await expect(cash).toBeEnabled();
   await month.click();await page.getByRole("option",{name:"Dec",exact:true}).click();
   await expect(cash).toContainText("GHS 1,234.57");
   // Realtime event after response changes is simulated; no business mutation.
   await expect.poll(()=>sockets.flatMap(s=>s.changes).some(c=>c.table==="payments"),{timeout:15000}).toBe(true);
   fault="partial";
   emitPayment();
   await expect(cash).toBeDisabled({timeout:30000});
   await expect(page.getByRole("button",{name:"Retry cash totals",exact:true})).toBeVisible({timeout:45000});
   await expect(cash).toContainText("—");
   await expect(page.getByRole("button",{name:/Clients with confirmed visit/})).toBeEnabled();
   fault="mismatch";
   const beforeMismatch=reads.filter(r=>r.table==="payments"&&r.status==="eq.approved").length;
   await page.getByRole("button",{name:"Retry cash totals",exact:true}).click();
   await expect.poll(()=>reads.filter(r=>r.table==="payments"&&r.status==="eq.approved").length).toBeGreaterThan(beforeMismatch);
   await expect(page.getByRole("button",{name:"Retry cash totals",exact:true})).toBeVisible({timeout:45000});
   await expect(cash).toBeDisabled();
   await expect(cash).toContainText("—");
   fault="none";
   await page.getByRole("button",{name:"Retry cash totals",exact:true}).click();
   await expect(cash).toContainText("GHS 1,234.57",{timeout:45000});
   // Corrected payment and register balance refresh through existing invalidation.
   payments[1000].amount=1234.58;leads[0].amt_paid=2234.58;
   emitPayment();
   await expect(cash).toContainText("GHS 1,234.58",{timeout:45000});
   fault="register";emitPayment();
   await expect(page.getByRole("alert").filter({hasText:"The client register could not be verified"})).toBeVisible({timeout:45000});
   await expect(cash).toHaveCount(0);
   fault="none";await page.getByRole("button",{name:"Retry register",exact:true}).click();
   await expect(cash).toContainText("GHS 1,234.58",{timeout:45000});
   // A newly included client after the first register page opens the same full-row directory.
   await search.fill("ZZ late page buyer");
   await page.getByRole("button",{name:/ZZ late page buyer.*1 deal/}).filter({visible:true}).click();
   await expect(page.getByText("Customer 360",{exact:true})).toBeVisible({timeout:45000});
   await expect(page.getByText("ZZ late page buyer",{exact:true}).filter({visible:true}).first()).toBeVisible();
   await page.getByRole("button",{name:"Back",exact:true}).click();
   await expect(page).toHaveURL(new URL("/dashboard/clients",app).toString());
   await expect(search).toBeVisible();
   await expect(search).toHaveValue("ZZ late page buyer");
   // Fresh page with no cached payment evidence: never render an apparent zero.
   fault="first";
   await page.reload({timeout:90000});
   await expect(cash).toBeVisible({timeout:45000});
   await expect(page.getByRole("button",{name:"Retry cash totals",exact:true})).toBeVisible({timeout:45000});
   await expect(cash).toContainText("—");
   await expect(cash).toBeDisabled();
   fault="none";await page.getByRole("button",{name:"Retry cash totals",exact:true}).click();
   await expect(cash).toContainText("GHS 1,234.58",{timeout:45000});
   assert.deepEqual(writes,[]);
   console.log("PASS Manager 390px: complete register",registerReads.map(r=>r.offset),"cash pages",cashReads.filter(r=>r.leadId.includes(leads[0].id)).map(r=>r.offset),"exact cash, zero, failed reads, recovery, corrected amount and late-page client opening");
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
