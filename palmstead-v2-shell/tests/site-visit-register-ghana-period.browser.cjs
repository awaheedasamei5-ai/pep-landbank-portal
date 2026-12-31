// Full local Site Visits register with fictional data; all external requests blocked.
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const origin=process.env.REGISTER_ORIGIN||'http://127.0.0.1:21801',api=process.env.REGISTER_API||'http://127.0.0.1:21802';
assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(api).hostname,'127.0.0.1');assert.notEqual(origin,api);
const id=n=>'c6120000-0000-4000-8000-'+String(n).padStart(12,'0');
const manager={id:id(1),agent_key:'fixture-manager',name:'Fictional Manager',role:'manager',active:true,email:'manager@example.test'};
const staff={id:id(2),agent_key:'fixture-staff',name:'Fictional Staff',role:'agent',active:true,email:'staff@example.test'};
const other={id:id(3),agent_key:'fixture-other',name:'Fictional Other',role:'agent',active:true,email:'other@example.test'};
const lead={id:id(20),agent_key:staff.agent_key,deleted_at:null};
const make=(n,name,date,changes={})=>({id:id(n),agent_key:staff.agent_key,agent_name:staff.name,name,contact:'0000000000',site:'Royal Palm Enclave, Tsopoli',visit_date:date,visit_time:'Sunday 12:00pm',client_pool:'personal',lead_id:null,attended:null,deleted_at:null,status:'Pending',...changes});
const visits=[
 make(10,'December finished','2026-12-20',{attended:true}),
 make(11,'January attended','2027-01-02',{attended:true,lead_id:lead.id}),
 make(12,'Sunday needs attendance','2027-01-03'),
 make(13,'Cancelled control','2027-01-03',{deleted_at:'2027-01-03T08:00:00Z',status:'Cancelled'}),
 make(14,'New end of week','2027-01-10'),
 make(15,'Other staff control','2027-01-04',{agent_key:other.agent_key,agent_name:other.name}),
];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||'/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 async function scenario(actor,timezone,run){
  const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:timezone,serviceWorkers:'block',reducedMotion:'reduce'});
  const exp=Math.floor(Date.parse('2027-12-01T00:00:00Z')/1000),token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:actor.id,role:'authenticated'})).toString('base64url'),'fictional'].join('.');
  const session={access_token:token,refresh_token:'fictional',token_type:'bearer',expires_at:exp,user:{id:actor.id,email:actor.email,role:'authenticated',aud:'authenticated',app_metadata:{},user_metadata:{}}};
  const calls=[],writes=[];
  await ctx.addInitScript(({session})=>localStorage.setItem('sb-127-auth-token',JSON.stringify(session)),{session});
  await ctx.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,ws=>ws.close());
  await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());if(url.origin===origin)return ['GET','HEAD'].includes(req.method())?route.continue():route.abort();if(url.origin!==api)return route.abort();
   const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   const json=(data,status=200,h={})=>route.fulfill({status,headers:{...cors,...h},json:data});
   const table=url.pathname.split('/').at(-1),q=url.searchParams,offset=Number(q.get('offset')||0),limit=Number(q.get('limit')||1000),object=req.headers().accept?.includes('vnd.pgrst.object');
   const send=rows=>{const part=rows.slice(offset,offset+limit);return object?json(part[0]??null):json(part,200,{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+rows.length});};
   if(url.pathname==='/auth/v1/user')return json(session.user);
   if(table==='has_permission')return json(true);
   if(table==='profiles'){
    if(req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
    return send(q.has('id')?[actor]:[manager,staff,other]);
   }
   if(table==='app_data_versions')return json({generation:'fictional-generation'});
   if(req.method()!=='GET'){writes.push(table);return json({message:'Fixture blocked write'},405);}
   if(table==='site_visits'){
    if(q.get('select')?.startsWith('id,agent_key,agent_name,name,contact,site,plot,visit_date'))calls.push({table,q:new URLSearchParams(q)});
    const from=q.getAll('visit_date').find(x=>x.startsWith('gte.'))?.slice(4),to=q.getAll('visit_date').find(x=>x.startsWith('lte.'))?.slice(4);
    const rows=visits.filter(v=>(actor.role==='manager'||v.agent_key===actor.agent_key)&&(!q.has('agent_key')||q.get('agent_key')==='eq.'+v.agent_key)&&(!from||v.visit_date>=from)&&(!to||v.visit_date<=to)
     &&(q.get('deleted_at')==='not.is.null'?!!v.deleted_at:!v.deleted_at)&&(!q.has('attended')||(q.get('attended')==='eq.true'?v.attended===true:v.attended===null))
     &&(!q.has('lead_id')||!!v.lead_id)).sort((a,b)=>b.visit_date.localeCompare(a.visit_date)||a.id.localeCompare(b.id));
    return send(rows);
   }
   if(table==='leads'&&q.get('select')==='id,agent_key,deleted_at'){
    calls.push({table,q:new URLSearchParams(q)});
    return send(q.get('id')?.includes(lead.id)&&(!q.has('agent_key')||q.get('agent_key')==='eq.'+lead.agent_key)?[lead]:[]);
   }
   return send([]);
  });
  const page=await ctx.newPage(),clock=async instant=>{await page.clock.setFixedTime(new Date(instant));await page.evaluate(()=>window.dispatchEvent(new Event('focus')));};
  try{await run(page,clock,calls);assert.ok(!writes.some(t=>/site_visit|sms|lead|payment/i.test(t)));assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);}
  catch(err){console.error((await page.locator('body').innerText().catch(()=>'' )).slice(0,5000),calls.map(x=>[x.table,x.q.toString()]));throw err;}
  finally{await ctx.close();}
 }
 const year=page=>page.locator('input[type=number][min="2015"]');
 const queue=page=>page.getByRole('button',{name:/Confirm attendance/}).locator('strong');
 const kpi=page=>page.getByText('Past attendance unconfirmed',{exact:true}).locator('..').locator('div').first();
 const name=(page,text)=>page.getByText(text,{exact:true});
 const visitPath='/dashboard/site-visits';
 try{
  for(const tz of ['Africa/Accra','America/Los_Angeles','Pacific/Auckland']){
   await scenario(manager,tz,async(page,clock,calls)=>{
    await page.clock.setFixedTime(new Date('2026-12-31T23:55:00Z'));await page.goto(origin+visitPath,{timeout:120000});
    await expect(name(page,'December finished')).toBeVisible({timeout:60000});
    await page.getByRole('button',{name:'Year',exact:true}).click();await expect(year(page)).toHaveValue('2026');
    await clock('2027-01-01T00:05:00Z');await expect(year(page)).toHaveValue('2026');
    await expect(name(page,'December finished')).toBeVisible();await expect(name(page,'January attended')).toHaveCount(0);
    await page.reload();await expect(page.locator('input[type=month]')).toHaveValue('2027-01',{timeout:60000});
    await page.getByRole('button',{name:'Year',exact:true}).click();await expect(year(page)).toHaveValue('2027');
    await expect(name(page,'January attended')).toBeVisible();await expect(name(page,'December finished')).toHaveCount(0);
    await year(page).fill('2026');await expect(name(page,'December finished')).toBeVisible();
    await clock('2027-01-03T23:55:00Z');await expect(year(page)).toHaveValue('2026');
    await page.getByText('More filters',{exact:true}).click();
    await page.getByLabel('Filter by staff recorder').selectOption(staff.agent_key);
    await expect(queue(page)).toHaveText('0');await expect(kpi(page)).toHaveText('0');
    const before=calls.filter(x=>x.table==='site_visits').length;
    await clock('2027-01-04T00:05:00Z');
    await expect(queue(page)).toHaveText('1');await expect(kpi(page)).toHaveText('1');
    await expect(year(page)).toHaveValue('2026');
    assert.ok(calls.filter(x=>x.table==='site_visits').length>=before);
    await page.getByRole('button',{name:/Confirm attendance/}).click();
    await expect(name(page,'Sunday needs attendance')).toBeVisible();
    await expect(name(page,'January attended')).toHaveCount(0);await expect(name(page,'Cancelled control')).toHaveCount(0);await expect(name(page,'Other staff control')).toHaveCount(0);
    await page.goto(origin+visitPath+'?fromPipeline=attended&from=2027-01-02&to=2027-01-02&agent='+staff.agent_key);
    await expect(name(page,'January attended')).toBeVisible({timeout:50000});
    await clock('2027-01-05T00:05:00Z');await expect(name(page,'January attended')).toBeVisible();await expect(name(page,'Sunday needs attendance')).toHaveCount(0);
    const exact=calls.filter(x=>x.table==='site_visits'&&x.q.get('attended')==='eq.true');assert.ok(exact.length);
    assert.ok(exact.every(x=>x.q.getAll('visit_date').join(',')==='gte.2027-01-02,lte.2027-01-02'));
    assert.ok(calls.some(x=>x.table==='leads'&&x.q.get('agent_key')==='eq.'+staff.agent_key));
    console.log('PASS',tz,'manager year selection, consistent midnight queue and KPI, exact Pipeline range');
   });
   await scenario(staff,tz,async(page,clock,calls)=>{
    await page.clock.setFixedTime(new Date('2027-01-03T23:55:00Z'));
    await page.goto(origin+visitPath+'?view=upcoming-week',{timeout:120000});
    await expect(name(page,'Sunday needs attendance')).toBeVisible({timeout:60000});
    await expect(name(page,'New end of week')).toHaveCount(0);
    await clock('2027-01-04T00:05:00Z');await expect(name(page,'New end of week')).toBeVisible({timeout:30000});
    await expect(name(page,'Sunday needs attendance')).toHaveCount(0);await expect(name(page,'Other staff control')).toHaveCount(0);
    const scoped=calls.filter(x=>x.table==='site_visits');
    assert.ok(scoped.some(x=>x.q.getAll('visit_date').join(',')==='gte.2027-01-03,lte.2027-01-09'));
    assert.ok(scoped.some(x=>x.q.getAll('visit_date').join(',')==='gte.2027-01-04,lte.2027-01-10'));
    assert.ok(scoped.every(x=>x.q.get('agent_key')==='eq.'+staff.agent_key));
    console.log('PASS',tz,'staff Home seven-day scope moves by one Ghana day');
   });
  }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
