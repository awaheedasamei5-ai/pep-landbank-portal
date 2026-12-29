/* Actual Pipeline/Company Leads at 390px; fictional session and ledger only. */
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const origin=process.env.PALMSTEAD_PIPELINE_ORIGIN||'http://127.0.0.1:21720';
const api=process.env.PALMSTEAD_PIPELINE_API||'http://127.0.0.1:21721';
assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(api).hostname,'127.0.0.1');assert.notEqual(origin,api);
const id=n=>'cd102010-1234-4abc-8010-'+String(n).padStart(12,'0');
const rows=(lead)=>Array.from({length:1001},(_,i)=>({id:id(1000+i),lead_id:lead.id,agent_key:i%2?lead.agent_key:'former-owner',amount:i===1000?10.23:i>=997?10000:.01,status:i===997?'pending':i===998?'voided':i===999?'declined':'approved',payment_date:'2026-12-01',receipt_number:'FIX-'+i,void_reason:i===998?'Fixture reversal':null,receipt_proof_path:i===1000?'fictional/proof':null,paid_after_approval:i===1000?20.20:null,balance_after_approval:i===1000?979.80:null,contract_total_at_approval:i===1000?1000:null}));
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_PIPELINE_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try{
 for(const scenario of ['staff','company-manager','cancel']){
  const role=scenario==='company-manager'?'manager':'agent';
  const actor={id:id(role==='agent'?1:2),agent_key:'fixture-'+role,name:'Fictional staff',role,email:'fixture@example.test',active:true};
  const lead={id:id(100),version:7,agent_key:role==='manager'?'company':actor.agent_key,name:'Fictional Ledger Lead',contact:'0200000000',client_no:'DEMO-001',date_added:'2026-11-01',plot_type:'Full Plot',no_plots:1,unit_price:1000,net_total:1000,grand_total:1000,amt_paid:20.20,deposit_target:100,payment_plan:'6 Months',address:'Fictional Location',deleted_at:null};
  const payments=rows(lead);const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  const exp=Math.floor(Date.now()/1000)+3600,token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:actor.id,role:'authenticated'})).toString('base64url'),'local-only'].join('.');
  const session={access_token:token,refresh_token:'local-only',token_type:'bearer',expires_in:3600,expires_at:exp,user:{id:actor.id,email:actor.email,app_metadata:{},user_metadata:{},role:'authenticated',aud:'authenticated'}};
  await context.addInitScript(({session,actor})=>{localStorage.setItem('sb-127-auth-token',JSON.stringify(session));localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));},{session,actor});
  await context.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,ws=>ws.close());
  let interrupted=scenario==='company-manager',holding=scenario==='cancel',release,heldSeen;
  const held=new Promise(r=>release=r),seen=new Promise(r=>heldSeen=r);
  const offsets=[],writes=[],auditScopes=[];
  await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin===origin)return ['GET','HEAD'].includes(req.method())?route.continue():route.abort();
    if(url.origin!==api)return route.abort();
    const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const json=(data,status=200,headers={})=>route.fulfill({status,headers:{...cors,...headers},json:data});
    const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??1000);
    const visible=(data,cap=limit)=>{const part=data.slice(offset,offset+cap);return json(part,200,{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+data.length});};
    if(url.pathname==='/auth/v1/user')return json(session.user);
    const table=url.pathname.split('/').at(-1);
    if(table==='has_permission')return json(role==='manager');
    if(table==='finance_payment_correction_links'){assert.ok(req.postDataJSON().p_payment_ids.length<=100);return json([]);}
    if(table==='profiles'&&req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
    if(req.method()!=='GET'){writes.push(table);return json({message:'Fixture disallows mutation'},405);}
    if(table==='profiles')return visible([actor]);
    if(table==='app_config'&&req.headers().accept?.includes('vnd.pgrst.object'))return json({});
    if(table==='payments' && url.searchParams.get('lead_id')==='in.('+lead.id+')' && !url.searchParams.get('select')?.includes('*') && !url.searchParams.get('status')){
      assert.match(req.headers().prefer??'',/count=exact/);assert.equal(url.searchParams.get('order'),'id.asc');assert.equal(limit,250);assert.ok(!url.searchParams.has('agent_key'));
      offsets.push(offset);
      if(holding&&offset===137){heldSeen();await held;}
      if(interrupted&&offset===137)return json([],200,{'content-range':'*/1001'});
      return visible(payments,137);
    }
    if(table==='audit_events'&&url.searchParams.get('entity_type')==='eq.payment'){
      const scope=url.searchParams.get('entity_id');assert.ok(scope?.startsWith('in.('));const ids=scope.slice(4,-1).split(',');assert.ok(ids.length<=75);auditScopes.push(...ids);return visible([]);
    }
    const records={leads:[lead],app_config:[{id:1}]}[table]??[];
    if(req.headers().accept?.includes('vnd.pgrst.object'))return json(records[0]??null);
    const selected=(url.searchParams.get('select')??'').split(',');
    return visible(records.filter(record=>['id','lead_id','agent_key'].every(key=>{const eq=url.searchParams.get(key);return !eq||!eq.startsWith('eq.')||String(record[key])===eq.slice(3);})).map(record=>selected.includes('*')||!selected.length?record:Object.fromEntries(selected.filter(f=>f in record).map(f=>[f,record[f]]))));
  });
  const page=await context.newPage();
  const path=(role==='manager'?'/dashboard/company-leads/':'/dashboard/pipeline/')+lead.id;
  try{
    await page.goto(origin+path,{timeout:90000});await expect(page.getByRole('heading',{name:lead.name,exact:true})).toBeVisible({timeout:45000});
    assert.deepEqual(offsets,[],'no ledger read on overview');
    await page.getByRole('tab',{name:'Payments',exact:true}).click();
    if(holding){
      await Promise.race([seen,new Promise((_,reject)=>setTimeout(()=>reject(Error('second page not held')),45000).unref())]);
      await page.getByRole('tab',{name:'Overview',exact:true}).click();holding=false;release();await page.waitForTimeout(500);
      assert.deepEqual(offsets,[0,137]);offsets.length=0;
      await page.getByRole('tab',{name:'Payments',exact:true}).click();
    }
    if(interrupted){
      await expect(page.getByRole('alert').filter({hasText:'Could not load payments.'})).toBeVisible({timeout:45000});
      await expect(page.getByRole('heading',{name:'Payment history',exact:true})).toHaveCount(0);
      await expect(page.getByRole('heading',{name:'Deposit & schedule',exact:true})).toHaveCount(0);
      assert.deepEqual(offsets,[0,137]);interrupted=false;offsets.length=0;
      await page.getByRole('button',{name:'Retry payments',exact:true}).click();
    }
    const section=page.getByRole('heading',{name:'Payment history',exact:true}).locator('..');
    await expect(section.locator('[class*="historyRow"]')).toHaveCount(1001,{timeout:45000});
    await expect(section.getByText(/10\.23/)).toHaveCount(1);await expect(section.getByText('Pending',{exact:true})).toHaveCount(1);await expect(section.getByText('Voided',{exact:true})).toHaveCount(1);
    const deposit=page.getByRole('heading',{name:'Deposit & schedule',exact:true}).locator('..');
    await expect(deposit.getByText(/20\.20/)).toBeVisible();await expect(deposit.getByText(/79\.80/)).toBeVisible();
    assert.deepEqual(offsets,[0,137,274,411,548,685,822,959]);
    if(role==='manager'){
      await page.getByRole('tab',{name:'Activity & notes',exact:true}).click();
      await expect.poll(()=>new Set(auditScopes).size,{timeout:45000}).toBe(1001);
      assert.deepEqual([...new Set(auditScopes)].sort(),payments.map(p=>p.id).sort());
      // React dev Strict Mode can cancel the initial two 75-ID reads then restart.
      // No request may exceed 75 IDs; no third chunk from that cancelled pass.
      assert.ok(auditScopes.length<=1151);
      await expect(page.getByRole('heading',{name:'Audit trail',exact:true})).toBeVisible();
    }
    assert.deepEqual(writes,[]);console.log('PASS',scenario,'1001 entries, exact approved deposit 20.20 / remaining 79.80, 8 capped reads; manager audit scope',auditScopes.length);
  }finally{holding=false;release();await context.close();}
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
