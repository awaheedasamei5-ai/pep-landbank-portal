/* Local signed-in browser fixture only. No external API/network mutations. */
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const origin = process.env.PALMSTEAD_CONVERSATION_ORIGIN || 'http://127.0.0.1:21724';
const api = process.env.PALMSTEAD_CONVERSATION_API || 'http://127.0.0.1:21721';
assert.equal(new URL(origin).hostname, '127.0.0.1');
assert.equal(new URL(api).hostname, '127.0.0.1');
assert.notEqual(origin, api);
const id = n => 'cc601010-1234-4abc-8010-'+String(n).padStart(12,'0');
const a = {id:id(1), agent_key:'fixture-a', name:'Staff A', role:'agent', email:'a@example.test', active:true};
const b = {id:id(2), agent_key:'fixture-b', name:'Staff B', role:'agent', email:'b@example.test', active:true};
const c = {id:id(3), agent_key:'emmanuel', name:'Company Editor', role:'agent', email:'c@example.test', active:true};
const m = {id:id(4), agent_key:'fixture-m', name:'Manager M', role:'manager', email:'m@example.test', active:true};
const r = {id:id(5), agent_key:'fixture-reader', name:'Company Reader', role:'agent', email:'r@example.test', active:true};
const leads = [
 {id:id(101), agent_key:a.agent_key, name:'Aster Development', contact:'0200000001'},
 {id:id(102), agent_key:b.agent_key, name:'Aster Development', contact:'0200000002'},
 {id:id(103), agent_key:'company', name:'Cedar Fictional Prospect', contact:'0200000003'},
].map(row => ({...row, date_added:'2026-11-12', stage:'1', plot_type:'Full Plot', no_plots:1, grand_total:42000, unit_price:42000, amt_paid:0}));
const names = [a,b,c,m,r];
const scenarios = [
 {actor:a,pool:'pipeline',lead:leads[0],readFailure:true,lostWrite:true},
 {actor:c,pool:'company-leads',lead:leads[2]},
 {actor:m,pool:'pipeline',lead:leads[1]},
 ...(process.env.PALMSTEAD_CONVERSATION_READER==='1' ? [{actor:r,pool:'company-leads',lead:leads[2],readOnly:true}] : []),
];
const selected = process.env.PALMSTEAD_CONVERSATION_ACTOR;
const fakeTime = '2026-12-06T10:20:00Z';

(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_PIPELINE_CHROMIUM||undefined,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try {
  for (const {actor,pool,lead,readFailure,lostWrite,readOnly} of scenarios.filter(s=>!selected||s.actor.agent_key===selected)) {
   const viewport = actor === m ? {width:1440,height:960} : {width:390,height:844};
   const context=await browser.newContext({viewport,serviceWorkers:'block',reducedMotion:'reduce'});
   const exp=Math.floor(Date.now()/1000)+3600;
   const token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:actor.id,role:'authenticated'})).toString('base64url'),'local-only'].join('.');
   const session={access_token:token,refresh_token:'local-only',token_type:'bearer',expires_in:3600,expires_at:exp,user:{id:actor.id,email:actor.email,app_metadata:{},user_metadata:{},role:'authenticated',aud:'authenticated'}};
   const stored=new Map();
   const writes=[];
   const selectors=[];
   let denyNextRead = !!readFailure;
   let loseWrite = !!lostWrite;
   let loseLookup = !!lostWrite;
   await context.addInitScript(({session,actor})=>{
    localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
    localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile:{key:actor.agent_key,name:actor.name,role:actor.role,active:true}},version:0}));
   },{session,actor});
   await context.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,s=>s.close());
   await context.route('**/*',async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin===origin)return req.method()==='GET'||req.method()==='HEAD'?route.continue():route.abort();
    if(url.origin!==api)return route.abort();
    const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
    const send=(json,status=200,headers={})=>route.fulfill({status,headers:{...cors,...headers},json});
    if(url.pathname==='/auth/v1/user')return send(session.user);
    const table=url.pathname.split('/').at(-1), owner=url.searchParams.get('agent_key'), exact=url.searchParams.get('id'), linked=url.searchParams.get('lead_id');
    if(table==='profiles'&&req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
    if(table==='has_permission')return send(actor===m || (actor===c||actor===r)&&req.postDataJSON()?.p_key==='company_leads.view');
    const visible=(rows)=>{
     const offset=Number(url.searchParams.get('offset')??0), n=Number(url.searchParams.get('limit')??1000);
     const part=rows.slice(offset,offset+n), total=(req.headers().prefer??'').includes('count=exact')?rows.length:'*';
     return send(part,200,{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+total});
    };
    if(table==='lead_conversations'){
     if(req.method()==='POST'){
      const payload=req.postDataJSON();
      writes.push(payload);
      if(readOnly||payload.lead_id!==lead.id||payload.author_key||payload.created_at)return send({code:'42501'},403);
      await new Promise(resolve=>setTimeout(resolve,75));
      const entry={...payload, author_key:actor.agent_key, created_at:fakeTime};
      if(stored.has(entry.id))return send({code:'23505'},409);
      stored.set(entry.id,entry);
      if(loseWrite){loseWrite=false;return send({message:'Fixture write response interrupted'},503);}
      return send([entry],201);
     }
     if(req.method()!=='GET')return send({message:'Unexpected mutation'},405);
     selectors.push({linked,exact});
     if(!exact&&denyNextRead){denyNextRead=false;return send({message:'Fixture history temporary unavailable'},400);}
     if(exact&&loseLookup){loseLookup=false;return send({message:'Fixture lookup temporary unavailable'},400);}
     return visible([...stored.values()].filter(row=>linked?.includes(row.lead_id)&&(!exact||exact==='eq.'+row.id)));
    }
    if(req.method()!=='GET')return send({message:'Fixture blocks mutations'},405);
    if(table==='profiles')return req.headers().accept?.includes('vnd.pgrst.object')?send(actor):visible(url.searchParams.has('id')?[actor]:owner?.startsWith('in.(')?names.filter(row=>owner.slice(4,-1).split(',').includes(row.agent_key)):names);
    if(table==='leads')return visible(leads.filter(row=>(!owner||owner==='eq.'+row.agent_key)&&(!exact||exact==='eq.'+row.id)));
    if(table==='app_config'&&req.headers().accept?.includes('vnd.pgrst.object'))return send({});
    return visible([]);
   });
   const page=await context.newPage();
   const register=origin+'/dashboard/'+pool;
   const registerView=register+'?view=register';
   if(process.env.PALMSTEAD_CONVERSATION_DIRECT==='1'){
    await page.goto(register+'/'+lead.id,{timeout:100000,waitUntil:'domcontentloaded'});
   }else{
    await page.goto(registerView,{timeout:100000,waitUntil:'domcontentloaded'});
    const link = actor===m ? page.getByRole('row').filter({hasText:lead.contact}).getByText(lead.name,{exact:true}) : page.getByText(lead.name,{exact:true}).filter({visible:true}).first();
    await link.click({timeout:25000});
   }
   await expect(page.getByRole('heading',{name:lead.name,exact:true})).toBeVisible({timeout:25000});
   assert.match(new URL(page.url()).pathname,new RegExp(lead.id+'/?$'));
   const identity = page.locator('header').filter({has:page.getByRole('heading',{name:lead.name,exact:true})});
   await expect(identity.getByText(lead.contact,{exact:true})).toBeVisible();
   await page.getByRole('tab',{name:'Conversations'}).click();
   const panel=page.getByRole('region',{name:'Client conversations'});
   if(readFailure){
    await expect(panel.getByRole('alert').filter({hasText:'Conversation history could not be loaded.'})).toBeVisible();
    await expect(panel.getByText('No timestamped conversations recorded yet.',{exact:false})).not.toBeVisible();
    await panel.getByRole('button',{name:'Retry history'}).click();
   }
   await expect(panel.getByText('No timestamped conversations recorded yet.',{exact:false})).toBeVisible({timeout:15000});
   if(readOnly){
    await expect(panel.getByRole('button',{name:'Record discussion'})).toHaveCount(0);
    assert.equal(writes.length,0);
   }else{
    await panel.getByRole('button',{name:'Record discussion'}).click();
    const note='Synthetic visit clarification for '+actor.name;
    await panel.getByLabel('What was discussed?').fill(note);
    await panel.getByLabel('Agreed next step (optional)').fill('Call again next week');
    await panel.getByRole('button',{name:'Save conversation'}).evaluate(button=>{
     // Same browser tick, before React could render its disabled state.
     button.form.requestSubmit(button);
     button.form.requestSubmit(button);
    });
    if(lostWrite){
     await expect(panel.getByText('The save could not be confirmed.',{exact:false})).toBeVisible();
     assert.equal(writes.length,1);
     await panel.getByRole('button',{name:'Retry save'}).click();
    }
    await expect(panel.getByText(note,{exact:true})).toHaveCount(1,{timeout:15000});
    await expect(panel.getByText('Call again next week',{exact:false})).toBeVisible();
    await expect(panel.locator('time')).toHaveAttribute('datetime',fakeTime);
    assert.equal(writes.length,lostWrite?2:1);
    assert.equal(new Set(writes.map(w=>w.id)).size,1);
    assert.equal(stored.size,1);
   }
   assert.ok(selectors.length>=1 && selectors.every(row=>row.linked?.includes(lead.id)&&leads.filter(value=>value.id!==lead.id).every(value=>!row.linked?.includes(value.id))));
   await page.getByRole('button',{name:'Back to leads',exact:true}).click();
   await expect(page).toHaveURL(registerView);
   console.log('PASS',actor.name,pool,'exact client, conversation load/save, and register return');
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
