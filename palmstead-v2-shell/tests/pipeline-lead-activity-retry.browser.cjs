/* Actual Pipeline activity retry budgets in a local 390px browser.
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
const baseline=process.env.PALMSTEAD_PIPELINE_OUTER_RETRY_BASELINE==='1';
const fields='id,agent_key,agent_name,client,action,detail,note,method,follow,outcome,call_started_at,call_ended_at,created_at,lead_id';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_PIPELINE_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try{
  for(const scenario of ['complete','transient','persistent-second','persistent-last','inconsistent']){
   const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
   const exp=Math.floor(Date.now()/1000)+3600,token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:staff.id,role:'authenticated'})).toString('base64url'),'local-only'].join('.');
   const session={access_token:token,refresh_token:'local-only',token_type:'bearer',expires_in:3600,expires_at:exp,user:{id:staff.id,email:staff.email,app_metadata:{},user_metadata:{},role:'authenticated',aud:'authenticated'}};
   await context.addInitScript(({session,staff})=>{
    localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
    localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile:{key:staff.agent_key,name:staff.name,role:staff.role,active:true}},version:0}));
   },{session,staff});
   await context.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,ws=>ws.close());
   let fault=scenario;const attempts=[],writes=[];
   const second=250,last=1000;
   const failOffset=scenario==='persistent-last'?last:second;
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin===origin)return ['GET','HEAD'].includes(req.method())?route.continue():route.abort();
    if(url.origin!==api)return route.abort();
    const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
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
     assert.equal(url.searchParams.get('lead_id'),'eq.'+lead.id);assert.equal(url.searchParams.get('order'),'created_at.desc,id.asc');
     assert.equal(limit,250);assert.match(req.headers().prefer??'',/count=exact/);
     const retry=Number(req.headers()['x-retry-count']??0);
     attempts.push({offset,retry});
     if(fault==='inconsistent'&&offset===second)return json([],200,{'content-range':'*/1001'});
     if(fault==='transient'&&offset===second&&attempts.filter(a=>a.offset===second).length===1)
       return json({message:'Temporary fixture failure'},503,{'retry-after':'0'});
     if(fault.startsWith('persistent')&&offset===failOffset)
       return json({message:'Persistent fixture failure'},503,fault==='persistent-last'?{}:{'retry-after':'0'});
     return visible(history);
    }
    const rows={leads:[lead],app_config:[{id:1}]}[table]??[];
    const selected=(url.searchParams.get('select')??'').split(',');
    return visible(rows.filter(record=>['id','lead_id','agent_key'].every(key=>{
      const eq=url.searchParams.get(key);return !eq||!eq.startsWith('eq.')||String(record[key])===eq.slice(3);
    })).map(record=>selected.includes('*')||!selected.length?record:Object.fromEntries(selected.filter(f=>f in record).map(f=>[f,record[f]]))));
   });
   const page=await context.newPage();await page.goto(origin+'/dashboard/pipeline/'+lead.id,{timeout:90000});
   await expect(page.getByRole('heading',{name:lead.name,exact:true})).toBeVisible({timeout:30000});
   await page.getByRole('tab',{name:'Activity & notes',exact:true}).click();
   const section=page.getByRole('heading',{name:'Activity',exact:true}).locator('../..');
   const failing=scenario.startsWith('persistent')||scenario==='inconsistent';
   const healthy=[0,250,500,750,1000].map(offset=>({offset,retry:0}));
   if(failing){
     await expect(section.getByRole('alert')).toContainText('Could not load activity.',{timeout:75000});
     await expect(section.getByText(/^Synthetic activity/)).toHaveCount(0);
     const one=scenario==='inconsistent'?[{offset:0,retry:0},{offset:250,retry:0}]:
       [...healthy.filter(a=>a.offset<failOffset),...[0,1,2,3].map(retry=>({offset:failOffset,retry}))];
     const expected=Array.from({length:baseline?4:1},()=>one).flat();
     assert.deepEqual(attempts,expected);
     console.log('FAULT',scenario, 'HTTP attempts',attempts.length, 'details',JSON.stringify(attempts));
     attempts.length=0;fault='complete';
     await section.getByRole('button',{name:'Retry',exact:true}).click();
   }
   await expect(section.getByText(/^Synthetic activity/)).toHaveCount(1001,{timeout:45000});
   await expect(section.getByText(/^Synthetic activity 1000/)).toHaveCount(1);
   const labels=await section.getByText(/^Synthetic activity/).allTextContents();
   assert.match(labels[0],/^Synthetic activity 0000/);assert.match(labels.at(-1),/^Synthetic activity 1000/);
   const expected=scenario==='transient'?[healthy[0],healthy[1],{offset:250,retry:1},...healthy.slice(2)]:healthy;
   assert.deepEqual(attempts,expected);
   assert.deepEqual(writes,[]);
   console.log('PASS',scenario,'390px Activity section, exact 1001 records, order preserved, no mutation',attempts.length,'HTTP attempts');
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
