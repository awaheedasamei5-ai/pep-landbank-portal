/* Actual Pipeline activity cancellation in a local 390px browser.
 * Synthetic auth/rows only; no external requests or writes. */
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const origin=process.env.PALMSTEAD_PIPELINE_ORIGIN||'http://127.0.0.1:21720';
const api=process.env.PALMSTEAD_PIPELINE_API||'http://127.0.0.1:21721';
assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(api).hostname,'127.0.0.1');assert.notEqual(origin,api);
const id=n=>'cd102010-1234-4abc-8010-'+String(n).padStart(12,'0');
const staff={id:id(1),agent_key:'fixture-only-staff',name:'Staff Fictional',role:'agent',email:'fixture@example.test',active:true};
const lead={id:id(100),version:7,agent_key:staff.agent_key,name:'Fictional Activity Lead',contact:'0200000000',client_no:'DEMO-001',
  date_added:'2026-11-01',plot_type:'Half Plot',no_plots:1,grand_total:50000,amt_paid:0,address:'Fictional Location'};
const history=Array.from({length:1001},(_,i)=>({id:id(1000+i),lead_id:lead.id,agent_key:staff.agent_key,agent_name:staff.name,client:lead.name,
  action:'Synthetic activity '+String(i).padStart(4,'0'),detail:'Example detail',note:null,method:'Phone',follow:null,outcome:'Reached',call_started_at:null,call_ended_at:null,
  created_at:i<500?'2026-12-27T08:00:00Z':'2026-12-26T08:00:00Z'}));
const baseline=process.env.PALMSTEAD_PIPELINE_CANCEL_BASELINE==='1';
const secondLead={...lead,id:id(101),name:'Fictional Second Lead',contact:'0200000001',client_no:'DEMO-002'};
const secondHistory=history.map((row,i)=>({...row,id:id(5000+i),lead_id:secondLead.id,client:secondLead.name,action:'Second activity '+String(i).padStart(4,'0')}));
const fields='id,agent_key,agent_name,client,action,detail,note,method,follow,outcome,call_started_at,call_ended_at,created_at,lead_id';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_PIPELINE_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try{
  for(const scenario of ['held-tab','backoff-tab','held-other-client']){
   const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
   const exp=Math.floor(Date.now()/1000)+3600,token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:staff.id,role:'authenticated'})).toString('base64url'),'local-only'].join('.');
   const session={access_token:token,refresh_token:'local-only',token_type:'bearer',expires_in:3600,expires_at:exp,user:{id:staff.id,email:staff.email,app_metadata:{},user_metadata:{},role:'authenticated',aud:'authenticated'}};
   await context.addInitScript(({session,staff})=>{
    localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
    localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile:{key:staff.agent_key,name:staff.name,role:staff.role,active:true}},version:0}));
   },{session,staff});
   await context.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,ws=>ws.close());
   let hold=true;const attempts=[],writes=[],failed=[];
   let release;const gate=new Promise(resolve=>{release=resolve});
   let entered=false;
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin===origin)return ['GET','HEAD'].includes(req.method())?route.continue():route.abort();
    if(url.origin!==api)return route.abort();
    const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range,retry-after'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const json=(data,status=200,headers={})=>route.fulfill({status,headers:{...cors,...headers},json:data});
    const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??1000);
    const visible=(data,total=data.length)=>{const part=data.slice(offset,offset+limit);return json(part,200,{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+total});};
    if(url.pathname==='/auth/v1/user')return json(session.user);
    const table=url.pathname.split('/').at(-1);
    if(table==='has_permission')return json(false);
    if(table==='profiles'&&req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
    if(req.method()!=='GET'){writes.push(table);return json({message:'Fixture disallows mutation'},405);}
    if(table==='profiles')return visible([staff]);
    if(table==='app_config'&&req.headers().accept?.includes('vnd.pgrst.object'))return json({});
    if(table==='activity_log'&&url.searchParams.get('select')===fields){
     const leadFilter=url.searchParams.get('lead_id');
     assert.ok(['eq.'+lead.id,'eq.'+secondLead.id].includes(leadFilter));
     assert.equal(url.searchParams.get('order'),'created_at.desc,id.asc');
     assert.equal(limit,250);assert.match(req.headers().prefer??'',/count=exact/);
     const retry=Number(req.headers()['x-retry-count']??0);
     const target=leadFilter.slice(3);
     attempts.push({target,offset,retry});
     if(hold&&target===lead.id&&offset===250&&retry===0){
       entered=true;
       if(scenario==='backoff-tab')return json({message:'Fictional retry'},503,{'retry-after':'3'});
       await gate;
     }
     try{return await visible(target===lead.id?history:secondHistory);}catch(e){if(!hold)return;throw e;}
    }
    const rows={leads:[lead,secondLead],app_config:[{id:1}]}[table]??[];
    const selected=(url.searchParams.get('select')??'').split(',');
    return visible(rows.filter(record=>['id','lead_id','agent_key'].every(key=>{
      const eq=url.searchParams.get(key);return !eq||!eq.startsWith('eq.')||String(record[key])===eq.slice(3);
    })).map(record=>selected.includes('*')||!selected.length?record:Object.fromEntries(selected.filter(f=>f in record).map(f=>[f,record[f]]))));
   });
   const page=await context.newPage();
   page.on('requestfailed',req=>{if(req.url().includes('/rest/v1/activity_log')&&new URL(req.url()).searchParams.get('select')===fields)failed.push({url:req.url(),error:req.failure()?.errorText});});
   await page.goto(origin+'/dashboard/pipeline/'+lead.id,{timeout:90000});
   await expect(page.getByRole('heading',{name:lead.name,exact:true})).toBeVisible({timeout:30000});
   await page.getByRole('tab',{name:'Activity & notes',exact:true}).click();
   await expect.poll(()=>entered).toBe(true);
   const section=page.getByRole('heading',{name:'Activity',exact:true}).locator('../..');
   await expect(section.getByText('Loading activity…')).toBeVisible();
   if(scenario==='held-other-client'){
     // Same app, actual global search navigation; no reload or direct URL switch.
     await page.keyboard.press('Control+j');
     const input=page.getByPlaceholder('Search dashboards, clients, and more…');
     await input.fill(secondLead.name);
     await page.getByRole('option').filter({hasText:secondLead.name}).click();
     await expect(page.getByRole('heading',{name:secondLead.name,exact:true})).toBeVisible({timeout:45000});
   }else{
     await page.getByRole('tab',{name:'Overview',exact:true}).click();
     await expect(page.getByRole('heading',{name:'Activity',exact:true})).toHaveCount(0);
   }
   hold=false;release();
   await page.waitForTimeout(scenario==='backoff-tab'?4200:1500);
   const a=attempts.filter(x=>x.target===lead.id);
   if(baseline){
     assert.ok(a.some(x=>x.offset===1000),JSON.stringify(a));
   }else{
     assert.deepEqual(a.map(x=>[x.offset,x.retry]),[[0,0],[250,0]]);
   }
   console.log('ABANDON',scenario,'baseline',baseline,'first lead HTTP attempts',a.length,'aborted',failed.length,JSON.stringify(a));
   if(!baseline){
     attempts.length=0;
     await page.getByRole('tab',{name:'Activity & notes',exact:true}).click();
     const prefix=scenario==='held-other-client'?/^Second activity/:/^Synthetic activity/;
     const target=scenario==='held-other-client'?secondLead.id:lead.id;
     const result=page.getByRole('heading',{name:'Activity',exact:true}).locator('../..');
     await expect(result.getByText(prefix)).toHaveCount(1001,{timeout:45000});
     await expect(result.getByText(scenario==='held-other-client'?/^Synthetic activity/:/^Second activity/)).toHaveCount(0);
     assert.deepEqual(attempts.map(x=>[x.target,x.offset,x.retry]),[0,250,500,750,1000].map(offset=>[target,offset,0]));
   }
   assert.deepEqual(writes,[]);
   console.log('PASS',scenario,'exact history restored',baseline?'baseline only':'1001 rows');
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
