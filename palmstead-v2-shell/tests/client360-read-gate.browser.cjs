/* Actual Client 360 at 390px, synthetic auth/rows, no external requests or writes. */
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const origin=process.env.PALMSTEAD_PIPELINE_ORIGIN||'http://127.0.0.1:21852';
const api=process.env.PALMSTEAD_PIPELINE_API||'http://127.0.0.1:21853';
assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(api).hostname,'127.0.0.1');assert.notEqual(origin,api);
const id=n=>'ca101010-1234-4abc-8010-'+String(n).padStart(12,'0'), name='Fictional Two Deal Client', contact='0200000000';
const tables=['site_visits','allocation_requests','contract_requests','complaints','contracts','contract_generations'];
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_PIPELINE_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try{
  for(const role of ['agent','manager']){
   const profile={id:id(role==='agent'?1:2),agent_key:'fixture-'+role,name:'Fictional '+role,role,active:true,email:role+'@example.test'};
   const lead={id:id(101),agent_key:profile.agent_key,name,contact,client_no:'DEMO-101',date_added:'2026-12-01',plot_type:'Half Plot',no_plots:1,grand_total:21000,amt_paid:1000,deleted_at:null};
   const second={...lead,id:id(102),client_no:'DEMO-102',plot_type:'Full Plot',grand_total:40000,amt_paid:2000};
   const decoy={...lead,id:id(103),name:'Unrelated Demo Customer',contact:'0200000001'};
   const visit={id:id(201),agent_key:profile.agent_key,name,contact,lead_id:null,site:'Legacy fixture site',plot:'Legacy visit plot',visit_date:'2026-12-05',created_at:'2026-12-05',status:'Attended'};
   const complaint={id:id(301),agent_key:profile.agent_key,name,contact,lead_id:null,category:'Legacy fictional case',status:'open',created_at:'2026-12-06'};
   const payment=(l,n)=>({id:id(n),lead_id:l.id,agent_key:l.agent_key,client_name:l.name,amount:l.amt_paid,status:'approved',payment_date:'2026-12-03',receipt_number:'FIX-'+n});
   const records={leads:[lead,second,decoy],site_visits:[visit,{...visit,id:id(202),name:decoy.name,contact:decoy.contact,site:'UNRELATED VISIT'}],
     complaints:[complaint,{...complaint,id:id(302),name:decoy.name,contact:decoy.contact,category:'UNRELATED CASE'}],
     payments:[payment(lead,401),payment(second,402),payment(decoy,403)],
     allocation_requests:[{id:id(501),lead_id:second.id,plot_number:'LINKED FIXTURE PLOT',status:'Allocated',created_at:'2026-12-04'},{id:id(502),lead_id:decoy.id,plot_number:'UNRELATED ALLOCATION',status:'Allocated',created_at:'2026-12-04'}],
     contract_generations:[{id:id(601),lead_id:lead.id,generated_at:'2026-12-07',generated_by_name:'Linked Fixture Issuer',version_number_snapshot:2},{id:id(602),lead_id:decoy.id,generated_at:'2026-12-07',generated_by_name:'UNRELATED ISSUER'}],
     app_config:[{id:1}]};
   const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
   const exp=Math.floor(Date.now()/1000)+3600, token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:profile.id,role:'authenticated'})).toString('base64url'),'fixture'].join('.');
   const session={access_token:token,refresh_token:'fixture',expires_at:exp,expires_in:3600,token_type:'bearer',user:{id:profile.id,email:profile.email,role:'authenticated',aud:'authenticated',app_metadata:{},user_metadata:{}}};
   await context.addInitScript(({session,profile})=>{
    localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
    localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile:{key:profile.agent_key,name:profile.name,role:profile.role,active:true}},version:0}));
   },{session,profile});
   await context.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,ws=>ws.close());
   let release;const held=new Promise(r=>release=r);let leadSeen;const seen=new Promise(r=>leadSeen=r);let resolved=false;
   const related=[],writes=[],ledger=[],registerReads=[];
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin===origin)return ['GET','HEAD'].includes(req.method())?route.continue():route.abort();
    if(url.origin!==api)return route.abort();
    const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const json=(data,status=200,headers={})=>route.fulfill({status,headers:{...cors,...headers},json:data});
    if(url.pathname==='/auth/v1/user')return json(session.user);
    const table=url.pathname.split('/').at(-1);
    if(table==='has_permission')return json(true);
    if(table==='profiles'&&req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
    if(req.method()!=='GET'){writes.push(table);return json({message:'Fixture disallows mutation'},405);}
    let rows=table==='profiles'?[profile]:records[table]??[];
    const select=url.searchParams.get('select')??'';
    const relatedOrder=table==='site_visits'?'visit_date.desc':table==='contract_generations'?'generated_at.desc':'created_at.desc';
    if(tables.includes(table)&&select.includes('*')&&url.searchParams.get('order')===relatedOrder&& !url.searchParams.has('limit'))related.push({table,resolved});
    if(role==='manager'&&table==='leads'&&select==='*'){
      assert.equal(url.searchParams.get('deleted_at'),'is.null');
      assert.equal(url.searchParams.get('order'),'name.asc,id.asc');
      assert.match(req.headers().prefer??'',/count=exact/);
      registerReads.push(Number(url.searchParams.get('offset')??0));
      if(!resolved){leadSeen();await held;}
    }
    if(table==='payments'&&url.searchParams.has('lead_id'))ledger.push(url.searchParams.get('lead_id'));
    for(const field of ['id','lead_id','agent_key']){
      const val=url.searchParams.get(field);
      if(val?.startsWith('eq.'))rows=rows.filter(r=>String(r[field])===val.slice(3));
      else if(val?.startsWith('in.(')){const ids=val.slice(4,-1).split(',');rows=rows.filter(r=>ids.includes(r[field]));}
    }
    if(req.headers().accept?.includes('vnd.pgrst.object'))return json(rows[0]??null);
    const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??1000);
    const part=rows.slice(offset,offset+limit);
    return json(part,200,{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+rows.length});
   });
   const page=await context.newPage();
   try{
    const nav=page.goto(origin+'/dashboard/clients/'+encodeURIComponent(name.toLowerCase()+'|'+contact.slice(-9)),{timeout:90000});
    if(role==='agent'){
      await nav;
      await expect(page.getByRole('heading',{name:'Client Database is Management-only'})).toBeVisible({timeout:45000});
      assert.deepEqual(related,[]);assert.deepEqual(ledger,[]);assert.deepEqual(writes,[]);
      console.log('PASS staff 390px existing management-only gate; no related reads');
      continue;
    }
    await Promise.race([seen,new Promise((_,reject)=>setTimeout(()=>reject(new Error('lead register never requested')),45000).unref())]);
    await page.waitForTimeout(700); // profile ready, selected leads deliberately unresolved
    // The parent now also waits for the same complete register; neither
    // overview visits, drawer related reads nor ledger may begin early.
    assert.deepEqual(related.filter(r=>!r.resolved).map(r=>r.table),[]);
    assert.deepEqual(ledger,[]);
    assert.deepEqual(registerReads,[0]);
    resolved=true;release();await nav;
    await expect(page.getByText('Customer 360',{exact:true})).toBeVisible({timeout:45000});
    const journey=page.getByRole('region',{name:'Client activity history'});
    await expect(journey.getByText('8 records',{exact:true})).toBeVisible({timeout:45000});
    await expect(journey.getByText('Lead opened',{exact:true})).toHaveCount(2);
    await expect(journey.getByText('Legacy fixture site',{exact:false}).first()).toBeVisible({timeout:45000});
    await expect(journey.getByText('Legacy fictional case',{exact:true}).first()).toBeVisible();
    await expect(journey.getByText('LINKED FIXTURE PLOT',{exact:true}).first()).toBeVisible();
    await expect(journey.getByText('Linked Fixture Issuer',{exact:false}).first()).toBeVisible();
    for(const word of ['UNRELATED VISIT','UNRELATED CASE','UNRELATED ALLOCATION','UNRELATED ISSUER'])await expect(page.getByText(word,{exact:false})).toHaveCount(0);
    assert.ok(tables.every(t=>related.some(r=>r.table===t&&r.resolved)));
    assert.deepEqual(registerReads,[0]);
    assert.ok(ledger.some(s=>s.includes(lead.id)&&s.includes(second.id)&&!s.includes(decoy.id)));
    assert.deepEqual(writes,[]);
    console.log('PASS',role,'390px one shared counted register, zero premature overview/drawer reads, two deals with legacy visit/case, exact linked docs & ledger',JSON.stringify(related));
    // Direct unmatched key must not open another customer's cached data or
    // start the drawer's broad related lookups after the register resolves.
    related.length=0;ledger.length=0;registerReads.length=0;
    await page.goto(origin+'/dashboard/clients/'+encodeURIComponent('missing fictional client|0209999999'),{timeout:90000});
    await expect(page.getByText('Client not found.',{exact:true})).toBeVisible({timeout:45000});
    await expect(page.getByText('Customer 360',{exact:true})).toHaveCount(0);
    await expect.poll(()=>related.filter(r=>r.table==='site_visits').length).toBe(1);
    assert.deepEqual(related.map(r=>r.table),['site_visits']);
    assert.deepEqual(registerReads,[0]);
    assert.ok(!ledger.some(s=>s.includes(lead.id)&&s.includes(second.id)&&!s.includes(decoy.id)));
    assert.deepEqual(writes,[]);
    console.log('PASS manager unmatched key: only legitimate parent reads, no drawer or retained customer data');

   }finally{resolved=true;release();await context.close();}
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
