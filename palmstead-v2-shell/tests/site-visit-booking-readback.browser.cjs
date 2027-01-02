/* Phone-sized booking readback journeys. Every backend request is fictional and intercepted. */
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const origin = process.env.BOOKING_ORIGIN || 'http://127.0.0.1:21568';
const api = process.env.BOOKING_API || 'http://127.0.0.1:21569';
assert.equal(new URL(origin).hostname,'127.0.0.1');
assert.equal(new URL(api).hostname,'127.0.0.1');
const actor = { id:'b0000000-0000-4000-8000-000000000001', agent_key:'fixture-agent', name:'Fictional Agent', role:'agent', active:true, email:'fixture@example.test' };
const linked = { id:'b0000000-0000-4000-8000-000000000003',agent_key:actor.agent_key,name:'Fictional Client',contact:'0240000000' };
const manager = { id:'b0000000-0000-4000-8000-000000000004',agent_key:'fixture-manager',name:'Fictional Manager',role:'manager',active:true,phone:'0000000009' };
const newLeadId='b0000000-0000-4000-8000-000000000005', visitId='b0000000-0000-4000-8000-000000000002';
const destination='Royal Palm Enclave, Tsopoli', pickup='Fictional boarding place';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.BOOKING_CHROMIUM||'/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try {
  for(const [kind,change] of [
   ['direct',null],['linked',null],['create-lead',null],
   ['direct',{contact:'+1 240000000'}],['linked',{visit_time:'09:00'}],
   ['create-lead',{transport:'Personal Vehicle'}],['direct',{pickup:'Different place'}],
   ['linked',{contact:null}],['create-lead',{visit_time:null}],
  ]){
   const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Africa/Accra',serviceWorkers:'block'});
   const exp=Math.floor(Date.parse('2027-12-01T00:00:00Z')/1000);
   const session={access_token:['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:actor.id,role:'authenticated'})).toString('base64url'),'fixture'].join('.'),refresh_token:'fixture',token_type:'bearer',expires_at:exp,expires_in:3600,user:{id:actor.id,email:actor.email,role:'authenticated',aud:'authenticated',app_metadata:{},user_metadata:{}}};
   const writes=[],sms=[],messages=[];
   await ctx.addInitScript(({session,actor})=>{localStorage.setItem('sb-127-auth-token',JSON.stringify(session));localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));},{session,actor});
   await ctx.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,ws=>ws.close());
   await ctx.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===origin)return ['GET','HEAD'].includes(req.method())?route.continue():route.abort();
    if(url.origin!==api)return route.abort();
    const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const json=(value,status=200,headers={})=>route.fulfill({status,headers:{...cors,...headers},json:value});
    const table=url.pathname.split('/').at(-1),q=url.searchParams,object=req.headers().accept?.includes('vnd.pgrst.object');
    const rows=data=>object?json(data[0]??null):json(data,200,{'content-range':data.length?'0-'+(data.length-1)+'/'+data.length:'*/0'});
    if(url.pathname==='/auth/v1/user')return json(session.user);
    if(table==='has_permission')return json(true);
    if(table==='profiles')return req.method()==='PATCH'?route.fulfill({status:204,headers:cors}):rows(q.has('id')?[actor]:[actor,manager]);
    if(table==='app_data_versions')return json({generation:'fixture'});
    if(table==='app_config')return json({id:1,company_phone:''});
    if(table==='leads'&&q.get('id')==='eq.'+linked.id)return rows(kind==='linked'?[linked]:[]);
    if(table==='site_visits'&&req.method()==='POST'||table==='create_site_visit_with_lead'){
     const payload=req.postDataJSON(); writes.push({table,payload});
     let row;
     if(table==='create_site_visit_with_lead'){
      const v=payload.p_visit;
      row={agent_key:actor.agent_key,agent_name:actor.name,name:v.name,contact:v.contact,site:v.site,plot:v.plot,visit_date:v.visitDate,visit_time:v.visitTime,transport:v.transport,pickup:v.pickup,client_pool:v.clientPool,lead_id:newLeadId};
     }else row=payload;
     return json({...row,id:visitId,status:'Pending',created_at:'2027-01-01T11:00:00Z',contact:'+233 24 000 0000',visit_time:'12:00:00',transport:'company vehicle',pickup:' '+pickup+' ',...change},201);
    }
    if(table==='send-sms'){sms.push(req.postDataJSON());return json({ok:true});}
    if(table==='messages'&&req.method()==='POST'){messages.push(req.postDataJSON());return json({},201);}
    if(['sms_log','schedule_items'].includes(table)&&req.method()==='POST')return json({},201);
    if(req.method()!=='GET'&&req.method()!=='HEAD')return json({message:'Fixture blocked unrelated mutation'},405);
    return rows([]);
   });
   const page=await ctx.newPage();
   try {
    await page.clock.setFixedTime(new Date('2027-01-01T11:00:00Z'));
    await page.goto(origin+'/dashboard/site-visits/new'+(kind==='linked'?'?leadId='+linked.id:''),{timeout:120000});
    if(kind!=='linked'){
     await page.getByRole('radio',{name:kind==='create-lead'?/Personal client/:/Not assigned/}).check({timeout:60000});
     await page.getByLabel('Full name').fill(linked.name);
     await page.getByLabel('Contact').fill(linked.contact);
     if(kind==='create-lead')await page.getByRole('checkbox',{name:/Add Fictional to my personal pipeline/}).check({timeout:30000});
    }else await expect(page.getByLabel('Full name')).toHaveValue(linked.name,{timeout:60000});
    await page.getByLabel('Mode of transportation').selectOption('Company Vehicle');
    await page.getByLabel('Pick-up location').fill(pickup);
    await page.getByLabel('Visit destination').selectOption(destination);
    await page.getByRole('button',{name:'Sun',exact:true}).click();
    await page.getByRole('button',{name:'Submit request'}).click({timeout:30000});
    const confirmation=page.getByRole('heading',{name:'Visit request saved'});
    if(change){
     await expect(page.getByRole('alert').filter({hasText:/could not verify whether/})).toBeVisible({timeout:15000});
     await expect(page.getByRole('link',{name:'Check Site Visits'})).toBeVisible();
     await expect(page.getByRole('button',{name:'Submit request'})).toHaveCount(0);
     await expect(confirmation).toHaveCount(0);
     await page.locator('form').evaluate(f=>f.requestSubmit());
     await page.waitForTimeout(200);
     assert.equal(sms.length,0);assert.equal(messages.length,0);
    }else{
     await expect(confirmation).toBeVisible({timeout:15000});
     await expect.poll(()=>sms.length).toBe(2);
     await expect.poll(()=>messages.length).toBe(1);
     const client=sms.find(s=>s.to===linked.contact);
     assert.ok(client);assert.match(client.message,/12:00 Ghana time/);
     assert.match(client.message,/Pickup check-in time and location will be confirmed separately/);
     assert.doesNotMatch(client.message,/09:00|Fictional boarding place/);
     if(kind==='create-lead')await expect(page.getByText(/was added to your personal pipeline/)).toBeVisible();
    }
    assert.equal(writes.length,1);
    const w=writes[0];assert.equal(w.table,kind==='create-lead'?'create_site_visit_with_lead':'site_visits');
    if(kind==='linked')assert.equal(w.payload.lead_id,linked.id);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
    console.log('PASS',kind,change?JSON.stringify(change):'canonical complete readback; one client SMS and one manager SMS/in-app fixture');
   }catch(e){console.error(await page.locator('body').innerText().catch(()=>''),writes,sms,messages);throw e;}
   finally{await ctx.close();}
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
