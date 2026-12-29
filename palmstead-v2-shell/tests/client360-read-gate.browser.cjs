/* Actual Client 360 at 390px, synthetic auth/rows, no external requests or writes. */
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const origin=process.env.PALMSTEAD_PIPELINE_ORIGIN||'http://127.0.0.1:21852';
const api=process.env.PALMSTEAD_PIPELINE_API||'http://127.0.0.1:21853';
assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(api).hostname,'127.0.0.1');assert.notEqual(origin,api);
const id=n=>'ca101010-1234-4abc-8010-'+String(n).padStart(12,'0'), name='Fictional Two Deal Client', contact='0200000000';
const tables=['site_visits','allocation_requests','complaints'];
const scopedTables=['activity_log','contract_requests','contracts','contract_generations'];
const longHistory=process.env.PALMSTEAD_CLIENT_LONG_HISTORY==='1';
const dossierTest=process.env.PALMSTEAD_CLIENT_DOSSIER==='1';
const cancelDossier=process.env.PALMSTEAD_CLIENT_DOSSIER_CANCEL==='1';
(async()=>{
 const { PDFDocument, StandardFonts }=require('pdf-lib');
 const original=await PDFDocument.create(), originalPage=original.addPage([500,700]);
 originalPage.drawText('FICTIONAL CONTRACT ORIGINAL',{x:30,y:640,font:await original.embedFont(StandardFonts.Helvetica),size:18});
 const originalBytes=Buffer.from(await original.save());
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_PIPELINE_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try{
  for(const role of ['agent','manager']){
   const profile={id:id(role==='agent'?1:2),agent_key:'fixture-'+role,name:'Fictional '+role,role,active:true,email:role+'@example.test'};
   const lead={id:id(101),agent_key:profile.agent_key,name,contact,client_no:'DEMO-101',date_added:'2026-12-01',plot_type:'Half Plot',no_plots:1,grand_total:21000,amt_paid:1000,deleted_at:null};
   const second={...lead,id:id(102),client_no:'DEMO-102',plot_type:'Full Plot',grand_total:40000,amt_paid:2000};
   const decoy={...lead,id:id(103),name:'Unrelated Demo Customer',contact:'0200000001'};
   const visit={id:id(201),agent_key:profile.agent_key,name,contact,lead_id:null,site:'Legacy fixture site',plot:'Legacy visit plot',visit_date:'2026-12-05',created_at:'2026-12-05',status:'Attended'};
   const complaint={id:id(301),agent_key:profile.agent_key,name,contact,lead_id:null,category:'Legacy fictional case',status:'open',created_at:'2026-12-06'};
   const payment=(l,n)=>({id:id(n),lead_id:l.id,agent_key:l.agent_key,client_name:l.name,amount:l.amt_paid,status:'approved',payment_date:'2026-12-03',receipt_number:dossierTest?null:'FIX-'+n});
   const activity=(l,n)=>({id:id(n),lead_id:l.id,agent_key:profile.agent_key,agent_name:profile.name,client:l.name,action:'Linked call',detail:'Fictional call '+n,created_at:'2026-12-08T08:00:00Z'});
   const history=longHistory?Array.from({length:1001},(_,i)=>activity(i%2?lead:second,10000+i)):[activity(lead,10000),activity(second,10001)];
   const decoyGenerations=Array.from({length:1001},(_,i)=>({id:id(20000+i),lead_id:decoy.id,generated_at:'2026-12-09',generated_by_name:'UNRELATED ISSUER',content_snapshot:[{text:'x'.repeat(1000)}],field_values_snapshot:{private:'synthetic only'}}));
   const conversations=dossierTest?Array.from({length:1001},(_,i)=>({id:id(40000+i),lead_id:i%2?lead.id:second.id,author_key:i%2?profile.agent_key:'former-fixture',channel:'call',body:'Dossier conversation '+String(i).padStart(4,'0'),created_at:'2026-12-10T09:00:00Z',next_action:null,next_action_date:null})).concat({id:id(49000),lead_id:decoy.id,author_key:'unrelated-staff',channel:'call',body:'UNRELATED CONVERSATION',created_at:'2026-12-10T09:00:00Z',next_action:null,next_action_date:null}):[];
   const records={lead_conversations:conversations,leads:[lead,second,decoy],site_visits:[visit,{...visit,id:id(202),name:decoy.name,contact:decoy.contact,site:'UNRELATED VISIT'}],
     complaints:[complaint,{...complaint,id:id(302),name:decoy.name,contact:decoy.contact,category:'UNRELATED CASE'}],
     payments:[payment(lead,401),payment(second,402),payment(decoy,403)],
     allocation_requests:[{id:id(501),lead_id:second.id,plot_number:'LINKED FIXTURE PLOT',status:'Allocated',created_at:'2026-12-04'},{id:id(502),lead_id:decoy.id,plot_number:'UNRELATED ALLOCATION',status:'Allocated',created_at:'2026-12-04'}],
     activity_log:[...history,activity(decoy,19000)],
     contract_requests:[{id:id(701),lead_id:lead.id,created_at:'2026-12-07',requested_by_name:'Linked request',status:'pending'},{id:id(702),lead_id:decoy.id,created_at:'2026-12-07',requested_by_name:'UNRELATED REQUEST'}],
     contracts:[{id:id(801),lead_id:second.id,created_at:'2026-12-07',created_by_name:'Linked contract metadata'},{id:id(802),lead_id:decoy.id,created_at:'2026-12-07',created_by_name:'UNRELATED CONTRACT'}],
     contract_generations:[...decoyGenerations,{id:id(601),lead_id:lead.id,generated_at:'2026-12-07',generated_by_name:'Linked Fixture Issuer',version_number_snapshot:2,pdf_storage_path:dossierTest?'fictional/contract.pdf':null,content_snapshot:[{text:'x'.repeat(1000)}],field_values_snapshot:{private:'synthetic only'}}],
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
   const related=[],writes=[],ledger=[],registerReads=[],scoped=[],exportPages=[],exportAuthors=[];let failExport=dossierTest,signatureReads=0,viewerChecks=0,viewerAllowed=true,holdExport=cancelDossier,exportSeen,releaseExport;
   const exportPageSeen=new Promise(r=>exportSeen=r),exportHeld=new Promise(r=>releaseExport=r);
   let holdActivity=longHistory,failActivity=false,releaseActivity,activityPageSeen;
   const activityHeld=new Promise(r=>releaseActivity=r),secondPage=new Promise(r=>activityPageSeen=r);
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin===origin)return ['GET','HEAD'].includes(req.method())?route.continue():route.abort();
    if(url.origin!==api)return route.abort();
    const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const json=(data,status=200,headers={})=>route.fulfill({status,headers:{...cors,...headers},json:data});
    if(url.pathname==='/auth/v1/user')return json(session.user);
    if(dossierTest&&url.pathname==='/storage/v1/object/sign/contract-pdfs/fictional/contract.pdf'){
      if(req.method()==='POST'){signatureReads++;return json({signedURL:'/object/sign/contract-pdfs/fictional/contract.pdf?token=fixture'});}
      if(req.method()==='GET')return route.fulfill({status:200,headers:{...cors,'content-type':'application/pdf'},body:originalBytes});
    }
    const table=url.pathname.split('/').at(-1);
    if(table==='has_permission')return json(true);
    if(table==='profiles'&&req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
    if(req.method()!=='GET'){writes.push(table);return json({message:'Fixture disallows mutation'},405);}
    let rows=table==='profiles'?(dossierTest?[profile,{id:id(99),agent_key:'former-fixture',name:'Former Fixture Staff',role:'agent',active:false},{id:id(98),agent_key:'unrelated-staff',name:'UNRELATED AUTHOR'}]:[profile]):records[table]??[];
    const select=url.searchParams.get('select')??'';
    if(dossierTest&&table==='profiles'&&select==='id,agent_key,role,active'){assert.equal(url.searchParams.get('id'),'eq.'+profile.id);viewerChecks++;if(!viewerAllowed)return json({...profile,active:false});}
    if(dossierTest&&table==='profiles'&&select==='agent_key,name'&&url.searchParams.has('agent_key')){
      const keys=url.searchParams.get('agent_key');assert.ok(keys.includes(profile.agent_key)&&keys.includes('former-fixture')&&!keys.includes('unrelated-staff'));assert.match(req.headers().prefer??'',/count=exact/);exportAuthors.push(keys);
    }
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
    const isScoped=scopedTables.includes(table)&&url.searchParams.has('lead_id')&&(table!=='activity_log'||url.searchParams.get('order')==='lead_id.asc,created_at.desc,id.asc');
    if(isScoped){
      const filter=url.searchParams.get('lead_id'),offset=Number(url.searchParams.get('offset')??0);
      assert.ok(filter.startsWith('in.('),filter);assert.ok(filter.includes(lead.id)&&filter.includes(second.id)&&!filter.includes(decoy.id));assert.match(req.headers().prefer??'',/count=exact/);
      assert.ok(!select.includes('content_snapshot')&&!select.includes('field_values_snapshot')&&!select.includes('client_kyc')&&!select.includes('*'));
      assert.equal(resolved,true);scoped.push({table,offset,select});
      if(table==='activity_log'&&offset===137&&holdActivity){activityPageSeen();await activityHeld;}
    }
    for(const field of ['id','lead_id','agent_key']){
      const val=url.searchParams.get(field);
      if(val?.startsWith('eq.'))rows=rows.filter(r=>String(r[field])===val.slice(3));
      else if(val?.startsWith('in.(')){const ids=val.slice(4,-1).split(',');rows=rows.filter(r=>ids.includes(r[field]));}
    }
    if(req.headers().accept?.includes('vnd.pgrst.object'))return json(rows[0]??null);
    const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??1000);
    const exportConversation=dossierTest&&table==='lead_conversations'&&url.searchParams.get('order')==='created_at.asc,id.asc';
    if(dossierTest&&table==='lead_conversations'){
      rows.sort((a,b)=>(url.searchParams.get('order')?.includes('desc')?-1:1)*a.id.localeCompare(b.id));
      assert.match(req.headers().prefer??'',/count=exact/);assert.ok(url.searchParams.get('lead_id').includes(lead.id)&&url.searchParams.get('lead_id').includes(second.id)&&!url.searchParams.get('lead_id').includes(decoy.id));
      if(exportConversation){
        exportPages.push(offset);
        if(holdExport&&offset===137){exportSeen();await exportHeld;}
        if(failExport&&offset===137)return json([],200,{'content-range':'*/'+rows.length});
      }
    }
    if(isScoped&&table==='activity_log')rows.sort((a,b)=>a.lead_id.localeCompare(b.lead_id)||a.id.localeCompare(b.id));
    if(isScoped&&table==='activity_log'&&offset===137&&failActivity) return json([],200,{'content-range':'*/'+rows.length});
    const dataRows=rows.slice(offset,offset+Math.min(limit,isScoped||dossierTest&&table==='lead_conversations'?137:limit));
    const part=isScoped?dataRows.map(r=>Object.fromEntries(select.split(',').map(k=>[k,r[k]]))):dataRows;
    return json(part,200,{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+rows.length});
   });
   const page=await context.newPage();
   try{
    const nav=page.goto(origin+'/dashboard/clients/'+encodeURIComponent(name.toLowerCase()+'|'+contact.slice(-9)),{timeout:90000});
    if(role==='agent'){
      await nav;
      await expect(page.getByRole('heading',{name:'Client Database is Management-only'})).toBeVisible({timeout:45000});
      assert.deepEqual(related,[]);assert.deepEqual(ledger,[]);assert.deepEqual(scoped,[]);assert.deepEqual(writes,[]);
      console.log('PASS staff 390px existing management-only gate; no related reads');
      continue;
    }
    await Promise.race([seen,new Promise((_,reject)=>setTimeout(()=>reject(new Error('lead register never requested')),45000).unref())]);
    await page.waitForTimeout(700); // profile ready, selected leads deliberately unresolved
    // The parent now also waits for the same complete register; neither
    // overview visits, drawer related reads nor ledger may begin early.
    assert.deepEqual(related.filter(r=>!r.resolved).map(r=>r.table),[]);
    assert.deepEqual(ledger,[]);assert.deepEqual(scoped,[]);
    assert.deepEqual(registerReads,[0]);
    resolved=true;release();await nav;
    await expect(page.getByText('Customer 360',{exact:true})).toBeVisible({timeout:45000});
    const journey=page.getByRole('region',{name:'Client activity history'});
    if(dossierTest){
      const button=page.getByRole('button',{name:'Download complete client record (PDF)'});
      await expect(journey.getByText('11 records',{exact:true})).toBeVisible({timeout:45000});
      await expect(button).toBeEnabled({timeout:45000});
      let downloads=0;page.on('download',()=>downloads++);
      if(cancelDossier){
        await button.click();await Promise.race([exportPageSeen,new Promise((_,reject)=>setTimeout(()=>reject(new Error('export page two not held')),45000).unref())]);
        await page.getByRole('button',{name:'Back',exact:true}).click();await expect(page.getByText('Customer 360',{exact:true})).toHaveCount(0);
        holdExport=false;releaseExport();await page.waitForTimeout(500);
        assert.deepEqual(exportPages,[0,137]);assert.equal(downloads,0);assert.equal(signatureReads,0);exportPages.length=0;
        await page.goto(origin+'/dashboard/clients/'+encodeURIComponent(name.toLowerCase()+'|'+contact.slice(-9)),{timeout:90000});
        await expect(button).toBeEnabled({timeout:45000});
        console.log('PASS leaving Customer 360 during export page two stops further pages and download');
      }
      await button.click();
      await expect(page.getByRole('alert').filter({hasText:/could not be loaded completely/})).toBeVisible({timeout:45000});
      assert.equal(downloads,0);assert.equal(signatureReads,0);assert.deepEqual(exportPages,[0,137]);exportPages.length=0;failExport=false;
      viewerAllowed=false;await button.click();
      await expect(page.getByRole('alert').filter({hasText:'Your access could not be verified. No PDF was saved.'})).toBeVisible({timeout:90000});
      assert.equal(downloads,0);assert.deepEqual(exportPages,[0,137,274,411,548,685,822,959]);assert.equal(signatureReads,1);exportPages.length=0;signatureReads=0;viewerAllowed=true;
      const pending=page.waitForEvent('download',{timeout:90000});await button.click();const download=await pending;
      const path='/tmp/palm-dossier-1001-conversations.pdf';await download.saveAs(path);
      const output=require('node:child_process').execFileSync('pdftotext',['-layout',path,'-'],{encoding:'utf8'});
      const matches=[...output.matchAll(/Dossier conversation (\d{4})/g)].map(m=>m[1]);assert.equal(matches.length,1001);assert.equal(new Set(matches).size,1001);assert.ok(matches.includes('0000')&&matches.includes('1000'));
      assert.match(output,/FICTIONAL CONTRACT ORIGINAL/);assert.match(output,/Former Fixture Staff/);assert.doesNotMatch(output,/UNRELATED CONVERSATION|UNRELATED AUTHOR/);
      assert.deepEqual(exportPages,[0,137,274,411,548,685,822,959]);assert.equal(signatureReads,1);assert.ok(viewerChecks>=1);assert.ok(exportAuthors.length>=1);
      assert.equal(downloads,1);assert.deepEqual(writes,[]);
      console.log('PASS actual dossier PDF all 1001 unique conversations, former staff names and exact mocked original contract PDF; bad page and revoked viewer block export; eight capped pages',path);
      continue;
    }
    if(longHistory){
      await Promise.race([secondPage,new Promise((_,reject)=>setTimeout(()=>reject(new Error('activity page two never requested')),45000).unref())]);
      assert.deepEqual(scoped.filter(r=>r.table==='activity_log').map(r=>r.offset),[0,137]);
      await page.getByRole('button',{name:'Back',exact:true}).click();
      await expect(page.getByText('Customer 360',{exact:true})).toHaveCount(0);
      holdActivity=false;releaseActivity();await page.waitForTimeout(600);
      assert.deepEqual(scoped.filter(r=>r.table==='activity_log').map(r=>r.offset),[0,137]);
      scoped.length=0;failActivity=true;
      await page.goto(origin+'/dashboard/clients/'+encodeURIComponent(name.toLowerCase()+'|'+contact.slice(-9)),{timeout:90000});
      await expect(page.getByRole('alert').filter({hasText:'The complete client history could not be verified'})).toBeVisible({timeout:45000});
      await expect(journey).toHaveCount(0);
      await expect(page.getByRole('button',{name:'Download complete client record (PDF)'})).toBeDisabled();
      assert.deepEqual(scoped.filter(r=>r.table==='activity_log').map(r=>r.offset),[0,137]);
      failActivity=false;scoped.length=0;
      await page.getByRole('button',{name:'Retry client records',exact:true}).click();
      await expect(journey.getByText('1010 records',{exact:true})).toBeVisible({timeout:45000});
      const pages=scoped.filter(r=>r.table==='activity_log').map(r=>r.offset);
      assert.deepEqual(pages,[0,137,274,411,548,685,822,959]);
      await expect(journey.getByRole('button',{name:/Show more/})).toBeVisible();
      assert.deepEqual(writes,[]);
      console.log('PASS 1001 activity rows, close cancels after page two, incomplete reopen no false history/dossier, retry complete eight capped pages',JSON.stringify(pages));
      continue;
    }
    await expect(journey.getByText('11 records',{exact:true})).toBeVisible({timeout:45000});
    await expect(journey.getByText('Lead opened',{exact:true})).toHaveCount(2);
    await expect(journey.getByText('Legacy fixture site',{exact:false}).first()).toBeVisible({timeout:45000});
    await expect(journey.getByText('Legacy fictional case',{exact:true}).first()).toBeVisible();
    await expect(journey.getByText('LINKED FIXTURE PLOT',{exact:true}).first()).toBeVisible();
    await expect(journey.getByText('Linked Fixture Issuer',{exact:false}).first()).toBeVisible();
    for(const word of ['UNRELATED VISIT','UNRELATED CASE','UNRELATED ALLOCATION','UNRELATED ISSUER'])await expect(page.getByText(word,{exact:false})).toHaveCount(0);
    assert.ok(tables.every(t=>related.some(r=>r.table===t&&r.resolved)));
    assert.ok(scopedTables.every(t=>scoped.filter(r=>r.table===t).length===1));
    await expect(journey.getByText('Linked call',{exact:true})).toHaveCount(2);
    await expect(page.getByText('UNRELATED REQUEST',{exact:false})).toHaveCount(0);
    await expect(page.getByText('UNRELATED CONTRACT',{exact:false})).toHaveCount(0);
    assert.deepEqual(registerReads,[0]);
    assert.ok(ledger.some(s=>s.includes(lead.id)&&s.includes(second.id)&&!s.includes(decoy.id)));
    assert.deepEqual(writes,[]);
    console.log('PASS',role,'390px one shared counted register, zero premature overview/drawer reads, two deals with legacy visit/case, exact linked docs & ledger',JSON.stringify(related));
    // Direct unmatched key must not open another customer's cached data or
    // start the drawer's broad related lookups after the register resolves.
    related.length=0;ledger.length=0;registerReads.length=0;scoped.length=0;
    await page.goto(origin+'/dashboard/clients/'+encodeURIComponent('missing fictional client|0209999999'),{timeout:90000});
    await expect(page.getByText('Client not found.',{exact:true})).toBeVisible({timeout:45000});
    await expect(page.getByText('Customer 360',{exact:true})).toHaveCount(0);
    await expect.poll(()=>related.filter(r=>r.table==='site_visits').length).toBe(1);
    assert.deepEqual(related.map(r=>r.table),['site_visits']);
    assert.deepEqual(registerReads,[0]);assert.deepEqual(scoped,[]);
    assert.ok(!ledger.some(s=>s.includes(lead.id)&&s.includes(second.id)&&!s.includes(decoy.id)));
    assert.deepEqual(writes,[]);
    console.log('PASS manager unmatched key: only legitimate parent reads, no drawer or retained customer data');

   }finally{resolved=true;release();releaseActivity();releaseExport();await context.close();}
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
