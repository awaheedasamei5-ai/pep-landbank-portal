/* Actual mounted Home route, 390px, exact fictional payment scopes only. */
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const app=new URL(process.env.PALMSTEAD_PIPELINE_ORIGIN||'http://127.0.0.1:21842');
const api=new URL(process.env.PALMSTEAD_PIPELINE_API||'http://127.0.0.1:21843');
assert.equal(app.hostname,'127.0.0.1');assert.equal(api.hostname,'127.0.0.1');assert.notEqual(app.origin,api.origin);
const day='2026-12-27';
const workers=[{id:'ca101010-1234-4abc-8010-000000000001',agent_key:'fictional-ag',name:'Fictional Staff',role:'agent',active:true,email:'staff@example.test'},
{id:'ca101010-1234-4abc-8010-000000000002',agent_key:'fictional-mgr',name:'Fictional Manager',role:'manager',active:true,email:'mgr@example.test'}];
(async()=>{
const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_PIPELINE_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
try{
for(const actor of workers){
 const context=await browser.newContext({viewport:{width:390,height:844},timezoneId:'Pacific/Auckland',reducedMotion:'reduce',serviceWorkers:'block'});
 const exp=Math.floor(Date.parse(day+'T12:00:00Z')/1000)+3600;
 const token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:actor.id,role:'authenticated'})).toString('base64url'),'fixture'].join('.');
 const session={access_token:token,refresh_token:'fixture',expires_at:exp,token_type:'bearer',user:{id:actor.id,email:actor.email,role:'authenticated',aud:'authenticated',app_metadata:{},user_metadata:{}}};
 await context.addInitScript(({session,actor})=>{
  localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
  localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
 },{session,actor});
 let count=0,active=true;const currentReads=[],writes=[];
 const amount=actor.role==='agent'?'1234.57':'2345.67';
 await context.routeWebSocket(url=>url.origin===api.origin.replace('http:','ws:'),socket=>socket.close());
 await context.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin===app.origin)return ['GET','HEAD'].includes(req.method())?route.continue():route.abort();
   if(url.origin!==api.origin)return route.abort();
   const cors={'access-control-allow-origin':app.origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   const send=(json,status=200,headers={})=>route.fulfill({json,status,headers:{...cors,...headers}});
   const visible=rows=>req.headers().accept?.includes('vnd.pgrst.object')?send(rows[0]??null):send(rows,200,{'content-range':(rows.length?'0-'+(rows.length-1):'*')+'/'+rows.length});
   const table=url.pathname.split('/').at(-1);
   if(url.pathname==='/auth/v1/token'&&url.searchParams.get('grant_type')==='password')return send({...session,expires_in:3600});
   if(url.pathname==='/auth/v1/user')return send(session.user);
   if(table==='has_permission')return send(true);
   if(table==='profiles'&&req.method()==='PATCH')return route.fulfill({status:204,headers:cors});
   if(table==='get_company_news_home_cached')return send({server_now:day+'T12:00:00Z',items:[]});
   if(table==='read_staff_confirmed_plan_streak')return send({day,window_start:'2026-12-20',run_count:0,run_start:null,last_confirmed:null});
   if(table==='read_staff_plan_deadline')return send({day,cutoff:'09:30'});
   if(table==='preview_staff_plan_receipt')return send({status:'not_ready',day});
   if(table==='read_sve_personal_meter')return send({status:'collecting',month:'2026-12-01'});
   if(!['GET','HEAD'].includes(req.method())){if(!url.pathname.includes('/rpc/'))writes.push(table);return send({message:'Fixture blocks other requests'},405);}
   if(table==='profiles')return visible(url.searchParams.has('id')?[actor]:workers);
   if(table==='app_config')return visible([{}]);
   if(table==='payments'&&url.searchParams.get('select')==='id,payment_date,amount'){
      const bounds=url.searchParams.getAll('payment_date');
      assert.equal(url.searchParams.get('status'),'eq.approved');assert.equal(url.searchParams.get('voided_at'),'is.null');
      if(actor.role==='agent')assert.equal(url.searchParams.get('agent_key'),'eq.'+actor.agent_key);else assert.equal(url.searchParams.has('agent_key'),false);
      if(active&&bounds.includes('gte.2026-12-01')&&bounds.includes('lte.'+day)){count++;currentReads.push(bounds);
        return visible([{id:'fictional-pay',payment_date:'2026-12-05',amount}]);}
      return visible([]);
   }
   return visible([]);
 });
 const page=await context.newPage();await page.clock.setFixedTime(new Date(day+'T12:00:00Z'));
 try{
   await page.goto(new URL('/dashboard/default?homeMonth=2026-12',app).href,{timeout:90000});
   const label=page.getByText('Payments Received',{exact:true});
   await expect(label).toBeVisible({timeout:30000});
   await expect(label.locator('..')).toContainText(actor.role==='agent'?'1,234.57':'2,345.67');
   const chart=page.getByRole('region',{name:'Sales Overview'});
   await expect(chart).toContainText('Dec 2026 vs Dec 2025');
   await expect(chart.locator('svg.recharts-surface').first()).toBeVisible({timeout:30000});
   await page.waitForTimeout(250);
   assert.equal(count,1,'two mounted observers must share one current exact scope HTTP read');
   assert.deepEqual(writes,[]);
   console.log('PASS 390px',actor.role,'exact selected-month payment and one request shared by KPI/chart',JSON.stringify(currentReads));
 }finally{await context.close();}
}
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
