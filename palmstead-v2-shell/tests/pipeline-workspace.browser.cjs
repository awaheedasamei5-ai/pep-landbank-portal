/* Local production or dev app only. All API traffic is replaced by fictional fixtures. */
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const origin = process.env.PALMSTEAD_PIPELINE_ORIGIN || 'http://127.0.0.1:21720';
const api = process.env.PALMSTEAD_PIPELINE_API || 'http://127.0.0.1:21721';
assert.equal(new URL(origin).hostname, '127.0.0.1');
assert.equal(new URL(api).hostname, '127.0.0.1');
assert.notEqual(origin, api);
const id = n => 'cd101010-1234-4abc-8010-'+String(n).padStart(12,'0');
const a={id:id(1),agent_key:'fixture-a',name:'Staff A',role:'agent',email:'a@example.test',active:true};
const b={id:id(2),agent_key:'fixture-b',name:'Staff B',role:'agent',email:'b@example.test',active:true};
const m={id:id(3),agent_key:'fixture-m',name:'Manager M',role:'manager',email:'m@example.test',active:true};
const actors=[a,b,m];
const picked=process.env.PALMSTEAD_PIPELINE_ACTOR;
const profileNavigation=process.env.PALMSTEAD_PIPELINE_NAV_PROFILE==='1';
const expectOverlap=process.env.PALMSTEAD_PIPELINE_NAV_EXPECT_OVERLAP==='1';
const sleep=(ms)=>new Promise(resolve=>setTimeout(resolve,ms));
const rows=[
  {id:id(101),name:'Aster Development',agent_key:a.agent_key,grand_total:65000,amt_paid:25000},
  {id:id(102),name:'Aster Development',agent_key:b.agent_key,grand_total:42000,amt_paid:8000},
  {id:id(103),name:'Cedar Company Prospect',agent_key:'company',assigned_agent_key:a.agent_key,grand_total:85000,amt_paid:18000},
  {id:id(104),name:'Archived fixture',agent_key:a.agent_key,deleted_at:'2026-12-05T01:00:00Z'},
  {id:id(105),name:'Beacon Families',agent_key:a.agent_key,grand_total:42500,amt_paid:33200},
  {id:id(106),name:'Copper Ridge',agent_key:b.agent_key,grand_total:48000,amt_paid:0},
].map((r,i)=>({date_added:'2026-11-12',created_at:'2026-11-12T09:20:00Z',stage:String(i%4+1),plot_type:'Full Plot',no_plots:1,unit_price:r.grand_total,contact:'020000000'+i,lead_source:'Referral',...r}));

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_PIPELINE_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try{
 for(const actor of picked?actors.filter(actor=>actor.agent_key===picked):[a,m,b]){
  const context=await browser.newContext({viewport:actor===m?{width:1440,height:960}:{width:390,height:844},serviceWorkers:'block',reducedMotion:profileNavigation?'no-preference':'reduce'});
  const exp=Math.floor(Date.now()/1000)+3600;
  const token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:actor.id,role:'authenticated'})).toString('base64url'),'local-only'].join('.');
  const session={access_token:token,refresh_token:'local-only',token_type:'bearer',expires_in:3600,expires_at:exp,user:{id:actor.id,email:actor.email,app_metadata:{},user_metadata:{},role:'authenticated',aud:'authenticated'}};
  const reads=[];
  let timing=null;
  await context.addInitScript(({session,actor})=>{
   localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
   localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
  },{session,actor});
  await context.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,s=>s.close());
  await context.route('**/*',async route=>{
   const req=route.request(), url=new URL(req.url());
   if(url.origin===origin){
    if(timing && url.pathname===timing.path && req.headers().rsc==='1'){
     timing.route.push({started:Date.now()});
     await sleep(280);
    }
    return req.method()==='GET'||req.method()==='HEAD'?route.continue():route.abort();
   }
   if(url.origin!==api)return route.abort();
   const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   const send=(json,status=200,headers={})=>route.fulfill({status,headers:{...cors,...headers},json});
   if(url.pathname==='/auth/v1/user')return send(session.user);
   const table=url.pathname.split('/').at(-1), owner=url.searchParams.get('agent_key'), exact=url.searchParams.get('id'), leadId=url.searchParams.get('lead_id');
   if(table==='profiles'&&req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
   if(table==='has_permission')return send(actor===m || actor===a&&req.postDataJSON()?.p_key==='company_leads.view');
   if(req.method()!=='GET')return send({message:'Fixture blocks all mutations'},405);
   reads.push({table,owner,exact,leadId});
   const visible=(items)=>{
    const offset=Number(url.searchParams.get('offset')??0), n=Number(url.searchParams.get('limit')??1000);
    const part=items.slice(offset,offset+n), total=(req.headers().prefer??'').includes('count=exact')?items.length:'*';
    return send(part,200,{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+total});
   };
   if(table==='profiles')return req.headers().accept?.includes('vnd.pgrst.object')?send(actor):visible(url.searchParams.has('id')?[actor]:actors);
   if(table==='leads'){
    if(timing?.shared && !exact && owner==='eq.company'){
     timing.lead.push({started:Date.now(),owner});
     await sleep(320);
    }
    if(timing?.leadId && exact==='eq.'+timing.leadId){
     const event={started:Date.now(),owner};
     timing.lead.push(event);
     await sleep(320);
     event.responded=Date.now();
    }
    return visible(rows.filter(r=>!r.deleted_at&&(!owner||owner==='eq.'+r.agent_key)&&(!exact||exact==='eq.'+r.id)));
   }
   if(table==='payments'&&timing&&leadId==='eq.'+timing.leadId){
    timing.payments.push(Date.now());
    await sleep(180);
   }
   if(table==='payments')return visible(rows.filter((row)=>row.amt_paid && row.id && (!leadId || leadId.includes(row.id))).map((row,i)=>({
    id:id(200+i), lead_id:row.id, agent_key:row.agent_key, amount:row.amt_paid, payment_date:'2026-12-03', status:'approved', client_name:row.name,
   })));
   if(table==='activity_log')return visible(rows.filter((row)=>!row.deleted_at && (!leadId || leadId.includes(row.id))).map((row,i)=>({
    id:id(300+i), lead_id:row.id, agent_key:row.agent_key, client:row.name, action:'Call made', method:'Phone', created_at:'2026-12-0'+(i+1)+'T08:00:00Z',
   })));
   if(table==='app_config' &&req.headers().accept?.includes('vnd.pgrst.object'))return send({});
   return visible([]);
  });
  const page=await context.newPage();
  if(process.env.PALMSTEAD_PIPELINE_REPORT){
   const company = process.env.PALMSTEAD_PIPELINE_REPORT === 'company';
   const reportScope = company ? 'Company Leads' : actor===m ? 'Master Pipeline' : 'My Pipeline';
   await page.goto(origin+'/dashboard/'+(company?'company-leads':'pipeline')+'/reports',{timeout:100000,waitUntil:'domcontentloaded'});
   await expect(page.getByRole('heading',{name:reportScope+' Report',exact:true})).toBeVisible({timeout:25000});
   const selected = rows.filter(row=>!row.deleted_at&&(company?row.agent_key==='company':actor===m||row.agent_key===actor.agent_key));
   await expect.poll(() => reads.some(r=>r.table==='payments'&&r.leadId?.startsWith('in.')&&selected.every(row=>r.leadId.includes(row.id))),{timeout:12000}).toBe(true);
   const reportReads=reads.filter(r=>r.table==='leads');
   assert.ok(reportReads.some(r=>!r.exact&&(company?r.owner==='eq.company':actor===m?!r.owner:r.owner==='eq.'+actor.agent_key)));
   const paymentReads=reads.filter(r=>r.table==='payments');
   assert.ok(paymentReads.every(r=>r.leadId&&rows.filter(row=>!selected.includes(row)).every(row=>!r.leadId.includes(row.id))));
   console.log('PASS '+actor.role+' '+actor.agent_key+': '+reportScope+' report requests only its exact linked payment cohort');
   await context.close();
   continue;
  }
  await page.goto(origin+'/dashboard/pipeline',{timeout:100000});
  await expect(page.getByRole('heading',{name:actor===m?'Master Pipeline':'My pipeline',exact:true})).toBeVisible({timeout:25000});
  await expect(page.getByText('Beacon Families',{exact:true}).first()).toHaveCount(actor===b?0:1,{timeout:12000});
  await expect(page.getByText('Copper Ridge',{exact:true}).first()).toHaveCount(actor===a?0:1,{timeout:12000});
  await expect(page.getByText('Cedar Company Prospect',{exact:true}).first()).toHaveCount(actor===m?1:0);
  await expect(page.getByText('Archived fixture',{exact:true})).toHaveCount(0);
  assert.ok(reads.some(r=>r.table==='leads'&&!r.exact&&(actor===m ? !r.owner : r.owner==='eq.'+actor.agent_key)));
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+2),true);
  if(process.env.PALMSTEAD_PIPELINE_IMAGES&&actor!==b)await page.screenshot({path:process.env.PALMSTEAD_PIPELINE_IMAGES+'/'+(actor===m?'master-pipeline.png':'staff-pipeline.png'),fullPage:false,animations:'disabled'});
  console.log('PASS '+actor.role+' '+actor.agent_key+': register cohort and layout');
  const own = actor===b?rows[1]:rows[0];
  const search=page.getByRole('searchbox',{name:'Search leads by name or contact'});
  await search.fill(own.name);
  const recordLink=actor===m ? page.getByRole('row').filter({hasText:own.contact}).getByRole('button',{name:own.name,exact:true}) : page.getByRole('button',{name:own.name,exact:true});
  if(profileNavigation){
   async function measure(register, target, button, path, owner, detailPaymentsAllowed){
    await expect(button).toBeVisible();
    timing={path,leadId:target.id,route:[],lead:[],payments:[]};
    await page.evaluate(({name})=>{
     window.__clientNavigationMarks={};
     document.addEventListener('click',()=>{
      const marks=window.__clientNavigationMarks;
      marks.click=Date.now();
      const observer=new MutationObserver(()=>{
       const headings=[...document.querySelectorAll('h1')];
       const loading=headings.find(node=>node.textContent==='Opening client record');
       if(loading && !marks.opening) marks.opening=Date.now();
       const verified=headings.find(node=>node.textContent===name);
       if(!verified)return;
       marks.data=Date.now();
       marks.animationCssMs=parseFloat(getComputedStyle(verified.closest('section')).animationDuration)*1000;
       observer.disconnect();
      });
      observer.observe(document.body,{childList:true,subtree:true,characterData:true});
     },{once:true,capture:true});
    },{name:target.name});
    await button.click();
    await expect(page).toHaveURL(origin+path);
    const workspace=page.getByRole('region',{name:target.name,exact:true});
    await expect(workspace.getByRole('heading',{name:target.name,exact:true})).toBeVisible();
    await expect(workspace.locator('header').first().getByText(target.contact,{exact:true})).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>window.__clientNavigationMarks.data)).toBeTruthy();
    // Count until the settled Overview, before selecting the Payments tab.
    await page.waitForTimeout(80);
    const beforePayments=timing.payments.length;
    await workspace.getByRole('tab',{name:'Payments',exact:true}).click();
    if(detailPaymentsAllowed) await expect.poll(()=>timing.payments.length).toBe(1);
    else if(expectOverlap) await expect(workspace.getByRole('heading',{name:'Payment summary'})).toBeVisible();
    const marks=await page.evaluate(()=>window.__clientNavigationMarks);
    const offsets=(events)=>events.map(event=>event.started-marks.click);
    const report={actor:actor.agent_key,workspace:register,routeStart:offsets(timing.route),drawerShell:marks.opening?marks.opening-marks.click:null,exactLeadStart:offsets(timing.lead),verifiedLead:marks.data-marks.click,animationCssMs:marks.animationCssMs,paymentsBeforeTab:beforePayments,paymentRequests:timing.payments.length};
    assert.equal(timing.lead.length,1,JSON.stringify(report));
    assert.equal(timing.lead[0].owner,owner);
    assert.equal(timing.route.length,1,JSON.stringify(report));
    if(expectOverlap){
     assert.ok(timing.lead[0].started < timing.lead[0].responded,JSON.stringify(report));
     assert.ok(timing.lead[0].started < timing.route[0].started + 280,JSON.stringify(report));
     assert.equal(beforePayments,0,JSON.stringify(report));
     assert.equal(timing.payments.length, detailPaymentsAllowed?1:0,JSON.stringify(report));
    }
    console.log('NAV_PROFILE '+JSON.stringify(report));
    timing=null;
    await workspace.getByRole('button',{name:'Back to leads'}).click();
    await expect(page).toHaveURL(origin+'/dashboard/'+register);
    await expect(button).toBeFocused();
   }
   await measure('pipeline',own,recordLink,'/dashboard/pipeline/'+own.id,actor===m?null:'eq.'+actor.agent_key,true);
   if(actor!==b){
    const company=rows[2];
    // Separately time one real shell sidebar navigation. A verified
    // client row is a different milestone from the committed register shell.
    if(actor===m){
     timing={path:'/dashboard/company-leads',shared:true,route:[],lead:[],payments:[]};
     const sidebar=page.locator('a[href="/dashboard/company-leads"]').filter({visible:true}).first();
     await expect(sidebar).toBeVisible();
     await page.evaluate((name)=>{
      document.addEventListener('click',()=>{
       const marks={click:Date.now()};
       window.__sharedNavigationMarks=marks;
       const observer=new MutationObserver(()=>{
        const heading=[...document.querySelectorAll('h1,h2')].find(node=>node.textContent?.trim().toLowerCase()==='company leads');
        if(heading && !marks.shell) marks.shell=Date.now();
        const row=[...document.querySelectorAll('button[data-client-entry]')].find(node=>node.textContent?.trim()===name && node.getClientRects().length);
        if(!row)return;
        marks.data=Date.now();
        observer.disconnect();
       });
       observer.observe(document.body,{childList:true,subtree:true,characterData:true});
      },{once:true,capture:true});
     },company.name);
     await sidebar.click();
     await expect(page).toHaveURL(origin+'/dashboard/company-leads');
     await expect.poll(()=>page.evaluate(()=>window.__sharedNavigationMarks?.data)).toBeTruthy();
     const marks=await page.evaluate(()=>window.__sharedNavigationMarks);
     console.log('NAV_SHARED_PROFILE '+JSON.stringify({
      actor:actor.agent_key,routeStart:timing.route.map(event=>event.started-marks.click),shell:marks.shell?marks.shell-marks.click:null,
      listReadStart:timing.lead.map(event=>event.started-marks.click),verifiedRow:marks.data-marks.click,
     }));
     timing=null;
    } else await page.goto(origin+'/dashboard/company-leads',{timeout:70000,waitUntil:'domcontentloaded'});
    await measure('company-leads',company,page.getByRole('button',{name:company.name,exact:true}),'/dashboard/company-leads/'+company.id,'eq.company',actor===m);
   }
   await context.close();
   continue;
  }
  await recordLink.click({timeout:20000});
  await expect(page).toHaveURL(origin+'/dashboard/pipeline/'+own.id);
  const record=page.getByRole('region',{name:own.name,exact:true});
  const heading=record.getByRole('heading',{name:own.name,exact:true});
  await expect(heading).toBeVisible({timeout:22000});
  await expect(heading).toBeFocused();
  if(actor!==m){
   const unblocked=(el)=>{
    const rect=el.getBoundingClientRect();
    const topmost=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
    return rect.height>=44 && !!topmost && el.contains(topmost);
   };
   await expect.poll(()=>record.getByRole('button',{name:'Back to leads'}).evaluate(unblocked)).toBe(true);
   await expect.poll(()=>record.getByRole('button',{name:'Export client PDF'}).evaluate(unblocked)).toBe(true);
  }
  assert.ok(reads.some(r=>r.table==='leads'&&r.exact==='eq.'+own.id&&(actor===m?!r.owner:r.owner==='eq.'+actor.agent_key)));
  await expect(record.locator('header').first().getByText(own.contact,{exact:true})).toBeVisible();
  const tablist = record.getByRole('tablist',{name:'Client record sections'});
  await expect(tablist.getByRole('tab')).toHaveCount(6);
  assert.equal(await tablist.getByRole('tab',{name:'Conversations'}).evaluate(el=>{
   const text=[...el.childNodes].find(n=>n.nodeType===Node.TEXT_NODE);
   if(!text)return -1;
   const range=document.createRange();
   range.selectNode(text);
   return range.getClientRects().length;
  }),1);
  const tab=(name)=>tablist.getByRole('tab',{name,exact:true});
  await tab('Overview').focus();
  await tab('Overview').press('ArrowRight');
  await expect(tab('Conversations')).toBeFocused();
  await expect(tab('Overview')).toHaveAttribute('aria-selected','true');
  await tab('Conversations').press('Enter');
  await expect(record.getByRole('heading',{name:'Conversation history'})).toBeVisible();
  await tab('Payments').click();
  await expect(record.getByRole('heading',{name:'Payment history'})).toBeVisible();
  await tab('Visits & allocation').click();
  await expect(record.getByRole('heading',{name:'Site visits'})).toBeVisible();
  await tab('Documents').click();
  await expect(record.getByRole('tabpanel',{name:'Documents'}).getByText('Contract of Sale',{exact:true})).toBeVisible();
  await expect(record.getByRole('heading',{name:'Documentation & allocation'})).toHaveCount(actor===m?1:0);
  await tab('Activity & notes').click();
  await expect(record.getByRole('heading',{name:'Activity',exact:true})).toBeVisible();
  await expect(record.getByRole('heading',{name:'Audit trail'})).toHaveCount(actor===m?1:0);
  assert.equal(await record.evaluate(el=>getComputedStyle(el).animationName),'none');
  if(actor!==m){
   await page.setViewportSize({width:320,height:800});
   await page.addStyleTag({content:'html {font-size:200%}'});
   for(const name of ['Overview','Conversations','Payments','Visits & allocation','Documents','Activity & notes']){
    await expect(tab(name)).toBeVisible();
   }
   const layout=await tablist.evaluate(el=>({pane:el.clientWidth,scroll:el.scrollWidth,document:document.documentElement.clientWidth}));
   assert.ok(layout.pane > 0 && layout.scroll <= layout.pane && layout.pane <= layout.document,JSON.stringify(layout));
   await page.setViewportSize({width:390,height:844});
   await page.addStyleTag({content:'html {font-size:100%}'});
  }
  await tab('Overview').click();
  if(process.env.PALMSTEAD_PIPELINE_IMAGES && actor!==b){
   await page.evaluate(()=>window.scrollTo({top:0,behavior:"instant"}));
   await record.evaluate(el=>{el.scrollTop=0;});
   await page.screenshot({path:process.env.PALMSTEAD_PIPELINE_IMAGES+'/'+(actor===m?'client-workspace-manager.png':'client-workspace-staff.png'),fullPage:false,animations:'disabled'});
  }
  await record.getByRole('button',{name:'Back to leads'}).click();
  await expect(page).toHaveURL(origin+'/dashboard/pipeline');
  await expect(search).toHaveValue(own.name);
  await expect(recordLink).toBeFocused();
  if(actor!==b){
   await page.goto(origin+'/dashboard/company-leads',{timeout:70000,waitUntil:'domcontentloaded'});
   const companyRecord=page.getByRole('button',{name:rows[2].name,exact:true});
   await companyRecord.click({timeout:22000});
   await expect(page).toHaveURL(origin+'/dashboard/company-leads/'+rows[2].id);
   const company=page.getByRole('region',{name:rows[2].name,exact:true});
   await expect(company.getByRole('heading',{name:rows[2].name,exact:true})).toBeVisible({timeout:22000});
   assert.ok(reads.some(r=>r.table==='leads'&&r.exact==='eq.'+rows[2].id&&r.owner==='eq.company'));
   if(actor===a){
    await expect(company.getByRole('heading',{name:'Shared company lead'})).toBeVisible();
    await company.getByRole('tab',{name:'Conversations',exact:true}).click();
    await expect(company.getByRole('button',{name:'Record discussion'})).toHaveCount(0);
    await company.getByRole('tab',{name:'Payments',exact:true}).click();
    await expect(company.getByRole('heading',{name:'Payment summary'})).toBeVisible();
   }
   await company.getByRole('button',{name:'Back to leads'}).click();
   await expect(page).toHaveURL(origin+'/dashboard/company-leads');
   await expect(companyRecord).toBeFocused();
  }
  console.log('PASS '+actor.role+' '+actor.agent_key+': exact cohort, narrow related record entry, same-name fixture and width');
  await context.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
