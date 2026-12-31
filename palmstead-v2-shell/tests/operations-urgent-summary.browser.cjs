// Local actual mobile My Schedule route. All staff/tasks are fictional.
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const origin=process.env.PALMSTEAD_SCHEDULE_APP||'http://127.0.0.1:21731';
const api=process.env.PALMSTEAD_SCHEDULE_API||'http://127.0.0.1:21732';
assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(api).hostname,'127.0.0.1');
const uid=n=>'f1100000-0000-4000-8000-'+String(n).padStart(12,'0');
const profiles=[{id:uid(1),agent_key:'fixture-manager',name:'Fictional Management',role:'manager',active:true,email:'manager@example.test'},{id:uid(2),agent_key:'fixture-staff',name:'Fictional Staff',role:'agent',active:true,email:'staff@example.test'}];
const instant=new Date('2027-01-01T09:55:00Z');
const cols='id,assigned_to,title,item_date,start_time,end_time,status';
const make=(actor,n,date,title)=>({id:uid(n),owner_key:actor.agent_key,owner_name:actor.name,assigned_to:actor.agent_key,assigned_to_name:actor.name,title,notes:'Fixture details '+title+' '+('x'.repeat(768)),contact:'Fictional reference '+title,item_date:date,start_time:'10:00:00',end_time:'11:00:00',status:'open',created_at:'2026-12-01T00:00:00Z'});
const rows=profiles.flatMap((actor,i)=>[...Array.from({length:1000},(_,j)=>make(actor,10000*(i+1)+j,'2026-12-01','Older '+j)),make(actor,10000*(i+1)+1001,'2027-01-01','Due '+actor.name)]);
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||'/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try{
 for(const actor of profiles){
  const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId:actor.role==='manager'?'Pacific/Auckland':'Africa/Accra',serviceWorkers:'block',reducedMotion:'reduce'});
  const exp=Math.floor(+instant/1000)+172800,token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp,sub:actor.id,role:'authenticated'})).toString('base64url'),'fixture'].join('.');
  const session={access_token:token,refresh_token:'fixture',token_type:'bearer',expires_at:exp,user:{id:actor.id,email:actor.email,role:'authenticated',aud:'authenticated',app_metadata:{},user_metadata:{}}};
  const calls=[],details=[],writes=[];let failure=true,detailMode='error',releaseDetail,heldDetail;
  await ctx.addInitScript(({session})=>localStorage.setItem('sb-127-auth-token',JSON.stringify(session)),{session});
  await ctx.routeWebSocket(u=>u.hostname==='127.0.0.1'&&u.port===new URL(api).port,ws=>ws.close());
  await ctx.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());if(url.origin===origin)return route.continue();if(url.origin!==api)return route.abort();
   const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
   if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
   const json=(data,status=200,h={})=>route.fulfill({status,headers:{...cors,...h},json:data});
   const table=url.pathname.split('/').at(-1),q=url.searchParams,offset=Number(q.get('offset')||0),limit=Number(q.get('limit')||1000);
   const object=req.headers().accept?.includes('vnd.pgrst.object');
   const send=(records,cap=limit)=>{const part=records.slice(offset,offset+Math.min(limit,cap));return object?json(part[0]??null):json(part,200,{'content-range':(part.length?offset+'-'+(offset+part.length-1):'*')+'/'+records.length});};
   if(url.pathname==='/auth/v1/user')return json(session.user);
   if(table==='has_permission')return json(true);
   if(table==='attendance_site_visit_leave_dates')return json([]);
   if(table==='profiles'&&req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
   if(req.method()!=='GET'){
    // These are read-only RPCs used by other panels, not writes.
    if(table==='get_my_op_todo_push_override')return json({defaultMinutes:15,overrideMinutes:null,effectiveMinutes:15});
    if(['get_my_device_task_reminder_preferences','get_task_reminder_preference','get_my_task_reminder_preferences'].includes(table))return json([]);
    writes.push(table);return json({message:'Fixture blocks mutation or unexpected RPC'},405);
   }
   if(table==='app_data_versions')return json({generation:'fictional-generation'});
   if(table==='profiles')return send(q.get('select')==='agent_key,name,department'?profiles:[actor]);
   if(table==='op_todos'){
    const assigned=q.get('assigned_to')?.slice(3),exact=q.get('id')?.slice(3);
    assert.ok(assigned);if(actor.role!=='manager')assert.equal(assigned,actor.agent_key);
    if(exact){
     details.push({assigned,exact});
     if(detailMode==='hold'){heldDetail();await new Promise(resolve=>{releaseDetail=resolve;});}
     if(detailMode==='error')return json({message:'Fixture detail unavailable'},400);
     let row=rows.find(r=>r.id===exact&&r.assigned_to===assigned);
     if(detailMode==='closed')row={...row,status:'done'};
     if(detailMode==='moved')row={...row,item_date:'2027-01-02'};
     if(detailMode==='missing')return send([]);
     return send(row?[row]:[]);
    }
    const from=q.getAll('item_date').find(x=>x.startsWith('gte.'))?.slice(4),to=q.getAll('item_date').find(x=>x.startsWith('lte.'))?.slice(4);
    const list=rows.filter(r=>r.assigned_to===assigned&&r.item_date>=from&&r.item_date<=to);
    if(q.get('status')==='eq.open'){
     assert.equal(q.get('select'),cols);assert.equal(q.get('order'),'item_date.asc,start_time.asc.nullslast,id.asc');
     assert.match(req.headers().prefer??'',/count=exact/);
     assert.equal(from,'2026-10-03');assert.equal(to,'2027-01-04');
     calls.push({assigned,offset});
     if(failure&&offset>0)return json([],200,{'content-range':'*/1001'});
     return send(list,actor.role==='manager'?137:1000);
    }
    return send(list);
   }
   return send([]);
  });
  const page=await ctx.newPage();await page.clock.setFixedTime(instant);
  try{
   await page.goto(origin+'/dashboard/operations?view=schedule',{timeout:120000});
   await expect(page.getByText('Could not check overdue and upcoming tasks',{exact:true})).toBeVisible({timeout:60000});
   await expect(page.getByText('1000 overdue tasks',{exact:true})).toHaveCount(0);
   assert.equal(details.length,0);
   failure=false;await page.getByRole('button',{name:'Retry task check'}).click();
   await expect(page.getByText('1000 overdue tasks',{exact:true})).toBeVisible({timeout:30000});
   const task=page.getByRole('button',{name:'Open Due '+actor.name+', due 2027-01-01',exact:true});
   await expect(task).toBeVisible();assert.equal(details.length,0);
   await task.click();await expect(page.getByText('Could not verify this task. No changes are available until it loads.')).toBeVisible({timeout:30000});
   await expect(page.getByLabel('Task title',{exact:true})).toHaveCount(0);
   detailMode='ready';await page.getByRole('button',{name:'Retry task details'}).click();
   await expect(page.getByLabel('Task title',{exact:true})).toHaveValue('Due '+actor.name);
   await expect(page.getByLabel('Related client or reference (optional)')).toHaveValue('Fictional reference Due '+actor.name);
   await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
   for(const [mode,label] of [['closed','This task has changed or closed. Close and check the current schedule.'],['moved','This task has changed or closed. Close and check the current schedule.'],['missing','This task is no longer available in the selected schedule.']]){
    detailMode=mode;await task.click();await expect(page.getByText(label,{exact:true})).toBeVisible({timeout:30000});await expect(page.getByLabel('Task title',{exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Close',exact:true}).last().click();await expect(page.getByRole('dialog')).toHaveCount(0);
   }
   // Closing during transport must not reopen a dialog when stale bytes arrive.
   detailMode='hold';const held=new Promise(resolve=>{heldDetail=resolve;});
   await task.click();await held;
   await expect(page.getByText('Checking the current task details…',{exact:true})).toBeVisible();
   await page.keyboard.press('Escape');await expect(page.getByRole('dialog')).toHaveCount(0);
   detailMode='ready';releaseDetail();await page.waitForTimeout(200);
   await expect(page.getByRole('dialog')).toHaveCount(0);
   if(actor.role==='manager'){
    detailMode='ready';await page.getByRole('combobox',{name:'Choose schedule to view'}).click();
    await page.getByRole('option',{name:'Fictional Staff',exact:true}).click();
    const other=page.getByRole('button',{name:'Open Due Fictional Staff, due 2027-01-01',exact:true});
    await expect(other).toBeVisible({timeout:30000});await expect(task).toHaveCount(0);
    await other.click();await expect(page.getByLabel('Task title',{exact:true})).toHaveValue('Due Fictional Staff');
    assert.equal(details.at(-1).assigned,'fixture-staff');
   }
   assert.ok(calls.some(c=>c.offset===(actor.role==='manager'?959:1000)));
   assert.deepEqual(writes,[]);
   console.log('PASS',actor.role,'complete 1001 summaries, scoped fresh exact detail, failure/retry, closed/moved/unavailable', 'other blocked RPCs:',[...new Set(writes)]);
  }finally{await ctx.close();}
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
