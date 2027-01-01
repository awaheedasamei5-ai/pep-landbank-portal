/* 390px actual Customer 360 directory, exact lead selection and dossier.
 * All source rows, sessions and documents are fictional; external traffic blocked. */
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const {execFileSync}=require('node:child_process');
const origin=process.env.PALMSTEAD_PIPELINE_ORIGIN||'http://127.0.0.1:21852';
const api=process.env.PALMSTEAD_PIPELINE_API||'http://127.0.0.1:21853';
assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(api).hostname,'127.0.0.1');assert.notEqual(origin,api);
const id=n=>'ef101010-1234-4abc-8010-'+String(n).padStart(12,'0');
const name='Fictional Same Name';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_PIPELINE_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try{
  for(const role of ['agent','manager']){
   const actor={id:id(role==='agent'?1:2),agent_key:'fixture-'+role,name:'Fixture '+role,role,active:true,email:role+'@example.test'};
   const lead=(n,contact,paid,client_no)=>({id:id(n),agent_key:actor.agent_key,name,contact,client_no,date_added:'2026-12-01',plot_type:'Full Plot',stage:'1',no_plots:1,grand_total:paid*10,amt_paid:paid,deleted_at:null});
   const [a,b,c,d,e]=[lead(101,'',100,'DEMO-A'),lead(102,'-',200,'DEMO-B'),lead(103,'020 123 4567',300,'DEMO-C'),lead(104,'+233201234567',400,'DEMO-D'),lead(105,'+19201234567',500,'DEMO-E')];
   const leads=[a,b,c,d,e];
   const payment=(l,n)=>({id:id(n),lead_id:l.id,agent_key:actor.agent_key,client_name:name,amount:l.amt_paid,status:'approved',payment_date:'2026-12-02',reference_number:'PAY-'+l.client_no});
   const conversation=(l,n)=>({id:id(n),lead_id:l.id,author_key:actor.agent_key,channel:'call',body:'ONLY-'+l.client_no+'-CONVERSATION',created_at:'2026-12-03T10:00:00Z',next_action:null,next_action_date:null});
   const records={leads,payments:leads.map((l,i)=>payment(l,200+i)),lead_conversations:leads.map((l,i)=>conversation(l,400+i)),
    site_visits:[{id:id(501),lead_id:null,name,contact:'-',site:'UNLINKED WEAK VISIT',visit_date:'2026-12-04',created_at:'2026-12-04',agent_key:actor.agent_key,status:'Attended',deleted_at:null}],
    complaints:[{id:id(601),lead_id:null,name,contact:'',category:'UNLINKED WEAK CASE',status:'open',created_at:'2026-12-04',agent_key:actor.agent_key},
      {id:id(602),lead_id:a.id,name:'Different saved name',contact:null,category:'EXACT A CASE',status:'open',created_at:'2026-12-04',agent_key:actor.agent_key}],
    profiles:[actor],app_config:[{id:1}]};
   const ctx=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',acceptDownloads:true});
   const exp=Math.floor(Date.now()/1000)+3600,token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:actor.id,role:'authenticated'})).toString('base64url'),'fixture'].join('.');
   const session={access_token:token,refresh_token:'fixture',expires_at:exp,expires_in:3600,token_type:'bearer',user:{id:actor.id,email:actor.email,role:'authenticated',aud:'authenticated',app_metadata:{},user_metadata:{}}};
   await ctx.addInitScript(({actor,session})=>{localStorage.setItem('sb-127-auth-token',JSON.stringify(session));localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));},{actor,session});
   await ctx.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,ws=>ws.close());
   const scopes=[],writes=[];
   await ctx.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.origin===origin)return ['GET','HEAD'].includes(req.method())?route.continue():route.abort();if(url.origin!==api)return route.abort();
    const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const send=(json,status=200,headers={})=>route.fulfill({json,status,headers:{...cors,...headers}});
    if(url.pathname==='/auth/v1/user')return send(session.user);
    const table=url.pathname.split('/').at(-1);
    if(table==='has_permission')return send(true);
    if(table==='profiles'&&req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
    if(req.method()!=='GET'&&req.method()!=='HEAD'){writes.push(table);return send({message:'Fixture blocks mutation'},405);}
    const q=url.searchParams, select=q.get('select')??'';
    if(['contracts','contract_requests','contract_generations','lead_conversations'].includes(table)&&q.has('lead_id'))scopes.push({table,filter:q.get('lead_id')});
    let rows=(records[table]??[]).filter(r=>['id','lead_id','agent_key','status'].every(field=>{
      const v=q.get(field);
      return !v||(v.startsWith('eq.')?String(r[field])===v.slice(3):v.startsWith('in.(')?v.slice(4,-1).split(',').includes(String(r[field])):true);
    }));
    if(req.headers().accept?.includes('vnd.pgrst.object'))return send(rows[0]??null);
    const offset=Number(q.get('offset')??0),limit=Number(q.get('limit')??1000),part=rows.slice(offset,offset+limit);
    const projection=select&&!select.includes('*')&&!select.includes('(')?part.map(r=>Object.fromEntries(select.split(',').map(k=>[k,r[k]??null]))):part;
    return send(projection,200,{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+rows.length});
   });
   const page=await ctx.newPage();
   try {
    const old=origin+'/dashboard/clients/'+encodeURIComponent(name.toLowerCase()+'|');
    await page.goto(old,{timeout:90000});
    if(role==='agent'){
      await expect(page.getByRole('heading',{name:'Client Database is Management-only'})).toBeVisible({timeout:45000});assert.deepEqual(scopes,[]);console.log('PASS staff unchanged management-only gate');continue;
    }
    await expect(page.getByRole('alert').filter({hasText:'older link does not identify one client safely'})).toBeVisible({timeout:45000});
    await expect(page.getByRole('button',{name:'Download complete client record (PDF)'})).toHaveCount(0);
    assert.deepEqual(scopes,[]);
    await page.getByRole('button',{name:/DEMO-A/}).filter({visible:true}).click();
    const dossier=page.getByRole('button',{name:'Download complete client record (PDF)'});
    await expect(dossier).toBeEnabled({timeout:45000});
    await expect(page.getByText('DEMO-B',{exact:false}).filter({visible:true})).toHaveCount(0);
    await expect(page.getByText('UNLINKED WEAK VISIT',{exact:false})).toHaveCount(0);
    await expect(page.getByText('UNLINKED WEAK CASE',{exact:false})).toHaveCount(0);
    await expect(page.getByText('EXACT A CASE',{exact:false}).first()).toBeVisible();
    const stat=page.getByText('Paid',{exact:true}).filter({visible:true}).locator('..');
    await expect(stat).toContainText(/GHS 100$/);
    const wait=page.waitForEvent('download',{timeout:60000});await dossier.click();const file=await wait;
    const pdf=execFileSync('pdftotext',['-layout',await file.path(),'-'],{encoding:'utf8'});
    assert.match(pdf,/DEMO-A/);assert.match(pdf,/ONLY-DEMO-A-CONVERSATION/);assert.doesNotMatch(pdf,/DEMO-B|DEMO-C|DEMO-D|DEMO-E|UNLINKED WEAK/);
    assert.ok(scopes.length>0&&scopes.every(s=>s.filter.includes(a.id)&&!s.filter.includes(b.id)));
    await page.goto(origin+'/dashboard/clients/'+encodeURIComponent('lead:'+b.id),{timeout:90000});
    await expect(dossier).toBeEnabled({timeout:45000});await expect(stat).toContainText(/GHS 200$/);
    const waitB=page.waitForEvent('download',{timeout:60000});await dossier.click();const fileB=await waitB;
    const pdfB=execFileSync('pdftotext',['-layout',await fileB.path(),'-'],{encoding:'utf8'});
    assert.match(pdfB,/DEMO-B/);assert.match(pdfB,/ONLY-DEMO-B-CONVERSATION/);assert.doesNotMatch(pdfB,/DEMO-A|EXACT A CASE/);
    await page.goto(origin+'/dashboard/clients/'+encodeURIComponent(name.toLowerCase()+'|201234567'),{timeout:90000});
    await expect(page.getByRole('alert').filter({hasText:'older link does not identify one client safely'})).toBeVisible({timeout:45000});
    await page.getByRole('button',{name:/DEMO-C/}).filter({visible:true}).click();await expect(dossier).toBeEnabled({timeout:45000});await expect(stat).toContainText(/GHS 700$/);
    await expect(page.getByText('DEMO-D',{exact:false}).filter({visible:true}).first()).toBeVisible();await expect(page.getByText('DEMO-E',{exact:false}).filter({visible:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Back',exact:true}).click();
    await expect(page.getByRole('button',{name:/Contact unverified · DEMO-A/}).filter({visible:true})).toBeVisible({timeout:45000});
    await expect(page.getByRole('button',{name:/Contact unverified · DEMO-B/}).filter({visible:true})).toBeVisible();
    assert.deepEqual(writes,[]);console.log('PASS manager 390px: ambiguous old links require selection; separate GH₵100 and GH₵200 dossiers; domestic/+233 GH₵700 group excludes foreign suffix collision; no writes');
   }catch(error){console.error((await page.locator('body').innerText().catch(()=> '')).slice(0,6000),scopes,writes);throw error;}finally{await ctx.close();}
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
