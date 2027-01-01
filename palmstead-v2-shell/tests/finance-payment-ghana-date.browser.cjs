// Finance Log Payment Ghana midnight regression. Fictional session, proof and RPCs; external requests blocked.
const assert = require("node:assert/strict");
const { chromium, expect } = require("@playwright/test");
const app = new URL(process.env.PALMSTEAD_REPORT_APP || "http://127.0.0.1:21770");
const api = new URL(process.env.PALMSTEAD_REPORT_API || "http://127.0.0.1:21771");
assert.equal(app.hostname, "127.0.0.1");
assert.equal(api.hostname, "127.0.0.1");
assert.notEqual(app.origin, api.origin);
const {jsPDF}=require("jspdf");
const instant = new Date("2026-12-31T23:58:00Z");
const january = new Date("2027-01-01T00:03:00Z");
const id = n => "ff101010-1234-4abc-8010-" + String(n).padStart(12,"0");
const actors = [{id:id(1),agent_key:"fixture-manager",name:"Fictional manager",role:"manager",active:true,email:"manager@example.test"},{id:id(2),agent_key:"fixture-staff",name:"Fictional staff",role:"agent",active:true,email:"staff@example.test"}];
const payments = [
  {id:id(10),agent_key:"fixture-staff",client_name:"Fictional buyer",amount:1000, status:"approved",payment_date:"2026-12-31",payment_method:"Cash",leads:null},
  {id:id(11),agent_key:"fixture-staff",client_name:"Fictional buyer",amount:500,status:"pending",payment_date:"2026-12-31",payment_method:"Cash",leads:null},
  {id:id(12),agent_key:"other-staff",client_name:"Other buyer",amount:200,status:"approved",payment_date:"2026-12-05",payment_method:"Cash",leads:null},
  {id:id(13),agent_key:"other-staff",client_name:"Outside period",amount:9999,status:"approved",payment_date:"2026-11-30",payment_method:"Cash",leads:null},
];
const fakeLead={id:id(90),agent_key:"fixture-staff",name:"Fictional buyer",contact:"0200000000",client_no:"FIXTURE",plot_type:"Full Plot",grand_total:40000,amt_paid:0,deleted_at:null};
const facts = {payments,leads:[fakeLead]};
const savedPayment=id(81);
function select(s,key,expected) {
  return s.filter(r => r[key] === expected);
}
(async()=>{
 const browser = await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--disable-background-networking"]});
 try {
 for (const timezone of ["Africa/Accra","America/Los_Angeles"]) {
   const actor = actors[0];
   const initialPayments=payments.length;
   const context = await browser.newContext({viewport:{width:390,height:880},timezoneId:timezone,reducedMotion:"reduce",serviceWorkers:"block",acceptDownloads:true});
   const expires = Math.floor(+instant/1000)+7*86400;
   const token=["eyJhbGciOiJIUzI1NiJ9",Buffer.from(JSON.stringify({exp:expires,sub:actor.id,role:"authenticated"})).toString("base64url"),"fixture"].join(".");
   const session={access_token:token,refresh_token:"fixture",expires_at:expires,token_type:"bearer",user:{id:actor.id,email:actor.email,role:"authenticated",aud:"authenticated",app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({actor,session})=>{
      localStorage.setItem("sb-127-auth-token",JSON.stringify(session));
      localStorage.setItem("palmstead_v2_session",JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{actor,session});
   const unexpected=[];
   const mutations=[];let savedRequest=null;
   await context.routeWebSocket(url=>url.origin === api.origin.replace("http:","ws:"), socket=>{
     socket.onMessage(message=>{
       let frame;
       try { frame=JSON.parse(String(message)); } catch { return; }
       if(!Array.isArray(frame))return;
       const [join,ref,topic,event,payload]=frame;
       if(event==="phx_join"){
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
      if(method==="POST"&&table==="finance_log_client_payment_v2"){
        const body=req.postDataJSON();assert.equal(body.p_lead_id,fakeLead.id);assert.equal(body.p_amount,123.45);mutations.push([table,body]);
        if(!savedRequest){
          savedRequest=body.p_request_id;
          payments.push({id:savedPayment,lead_id:fakeLead.id,agent_key:fakeLead.agent_key,client_name:fakeLead.name,amount:123.45,status:"pending",payment_date:body.p_payment_date,payment_method:body.p_method,logged_by:actor.id,reference_number:body.p_reference,receipt_proof_path:"fixture-only/proof.pdf",proof_review_status:"unreviewed",created_at:instant.toISOString(),leads:{name:fakeLead.name}});
          return send({message:"Fixture response unconfirmed"},400);
        }
        assert.equal(body.p_request_id,savedRequest);
        assert.deepEqual(body,mutations.filter(([name])=>name==="finance_log_client_payment_v2")[0][1]);
        return send({payment_id:savedPayment,created:false,status:"pending",has_proof:true});
      }
      if(method==="POST"&&table==="finance_payment_correction_links"){assert.deepEqual(req.postDataJSON(),{p_payment_ids:[savedPayment]});return send([]);}
      if(method==="POST"&&table==="finance_allocation_correction_options"){assert.deepEqual(req.postDataJSON(),{p_lead_ids:[fakeLead.id]});return send([]);}
      if(table==="downloads" && method==="POST")return send({},201); // fictional local audit only
      if(method!=="GET" && method!=="HEAD"){unexpected.push([method,table]);return send({message:"Fixture blocks writes"},405);}
      if(table==="app_config" && object)return send({quote_company_name:"Fictional company"});
      let rows=[...(facts[table]??[])];
      if (table==="payments" && url.searchParams.get("order")?.startsWith("created_at")) rows=rows.filter(r=>r.id===savedPayment); // empty ledger fixture, no customer rows
      for(const [key,val] of url.searchParams){
        if(val.startsWith("gte."))rows=rows.filter(r=>r[key]>=val.slice(4));
        if(val.startsWith("lte."))rows=rows.filter(r=>r[key]<=val.slice(4));
        if(val.startsWith("eq."))rows=select(rows,key,val.slice(3));
        if(val.startsWith("in.("))rows=rows.filter(r=>val.slice(4,-1).split(",").includes(String(r[key])));
      }
      if(method==="HEAD")return route.fulfill({status:200,headers:{...cors,"content-range":(rows.length?"0-"+(rows.length-1):"*")+"/"+rows.length}});
      return visible(rows);
   });
   const page=await context.newPage();
   await page.clock.setFixedTime(instant);

   const log=page.getByRole("button",{name:"Log payment",exact:true});
   const dialog=page.getByRole("dialog",{name:"Log a payment"});
   const date=dialog.locator("#payment-date");
   const shift=async time=>{await page.clock.setFixedTime(time);await page.evaluate(()=>window.dispatchEvent(new Event("focus")));};
   await page.goto(new URL("/dashboard/finance?tab=payments",app).toString(),{timeout:90000});
   await expect(log).toBeEnabled({timeout:45000});
   await shift(january);
   await log.click();await expect(date).toHaveValue("2027-01-01");
   await page.keyboard.press("Escape");await expect(dialog).toHaveCount(0);
   await page.goto(new URL("/dashboard/finance?tab=payments&action=log-payment",app).toString(),{timeout:90000});
   await expect(date).toHaveValue("2027-01-01",{timeout:45000});
   await page.keyboard.press("Escape");await expect(dialog).toHaveCount(0);
   await shift(instant);await log.click();await expect(date).toHaveValue("2026-12-31");
   await dialog.getByPlaceholder("Search client by name…").fill(fakeLead.name);
   await dialog.getByRole("option",{name:/Fictional buyer/}).click();
   await dialog.locator("#payment-amount").fill("123.45");
   await dialog.locator("#payment-reference").fill("FIXTURE-123");
   const proof=new jsPDF();proof.text(["FICTIONAL TEST ONLY — NOT A REAL RECEIPT","Successful payment completed","Client: Fictional buyer","Amount: GHS 123.45","Reference: FIXTURE-123"],10,10);
   await dialog.locator("#payment-client-proof").setInputFiles({name:"fictional-test-proof.pdf",mimeType:"application/pdf",buffer:Buffer.from(proof.output("arraybuffer"))});
   await expect(dialog.getByText(/Details found|Receipt details need|Receipt details conflict|Receipt needs manual review/)).toBeVisible({timeout:45000});
   const exception=dialog.locator("#payment-scan-exception");
   if(await exception.count())await exception.fill("Fictional fixture only; no actual transaction or real receipt.");
   await dialog.locator("#payment-note").fill("Fictional rollover proof.");
   await shift(january);
   await expect(date).toHaveValue("2026-12-31");
   await expect(date).toHaveAttribute("max","2027-01-01");
   const submit=dialog.getByRole("button",{name:"Log pending payment",exact:true});
   await submit.click();
   await expect(dialog.getByText(/Confirm the actual date on the payment proof/)).toBeVisible();
   assert.equal(mutations.length,0);
   assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith("palmstead:finance:unconfirmed:")).length),0);
   await expect(dialog.getByText(fakeLead.name,{exact:true})).toBeVisible();
   await expect(dialog.locator("#payment-amount")).toHaveValue("123.45");
   await expect(dialog.locator("#payment-note")).toHaveValue("Fictional rollover proof.");
   await expect.poll(()=>dialog.locator("#payment-client-proof").evaluate(el=>el.files[0]?.name)).toBe("fictional-test-proof.pdf");
   if(timezone==="Africa/Accra"){
     await dialog.getByRole("button",{name:"Confirm date shown",exact:true}).click();
     await expect(date).toHaveValue("2026-12-31");
   }else{
     await date.fill("2027-01-02");await submit.click();
     await expect(dialog.getByText(/cannot be in the future/)).toBeVisible();
     assert.equal(mutations.length,0);
     await date.fill("2027-01-01");await expect(date).toHaveValue("2027-01-01");
   }
   await submit.click();
   await expect(dialog.getByText("Payment submission not confirmed",{exact:true})).toBeVisible({timeout:30000});
   assert.equal(mutations.length,1);
   const expectedDate=timezone==="Africa/Accra"?"2026-12-31":"2027-01-01";
   assert.equal(mutations[0][1].p_payment_date,expectedDate);
   await expect(date).toBeDisabled();await expect(dialog.locator("#payment-amount")).toBeDisabled();
   await shift(new Date("2027-01-02T00:03:00Z"));
   await dialog.getByRole("button",{name:"Retry same request",exact:true}).click();
   await expect(page.getByRole("heading",{name:"Client payment evidence"})).toBeVisible({timeout:30000});
   assert.equal(mutations.length,2);assert.deepEqual(mutations[0][1],mutations[1][1]);
   assert.equal(payments.filter(p=>p.id===savedPayment).length,1);
   assert.deepEqual(unexpected,[]);
   console.log("PASS",timezone,"fresh normal/SMS opens, stale untouched date blocked with form retained, explicit transaction date",expectedDate,"and identical retry after next midnight");
   payments.splice(initialPayments);
   await context.close();
 }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
