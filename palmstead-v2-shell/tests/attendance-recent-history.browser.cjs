// Local-only actual Management routes, synthetic records and no external calls.
const assert=require('node:assert/strict');
const {chromium,expect}=require('@playwright/test');
const origin=process.env.PALMSTEAD_ATTENDANCE_APP||'http://127.0.0.1:21701';
const api=process.env.PALMSTEAD_ATTENDANCE_API||'http://127.0.0.1:21702';
assert.equal(new URL(origin).hostname,'127.0.0.1');assert.equal(new URL(api).hostname,'127.0.0.1');
const uid=n=>`c0000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const actor={id:uid(1),agent_key:'lab-m',name:'Fictional Management',role:'manager',active:true,email:'manager@example.test'};
const instant=new Date('2026-12-31T23:59:00Z'), expiry=Math.floor(+instant/1000)+172800;
const token=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp:expiry,sub:actor.id,role:'authenticated'})).toString('base64url'),'fixture'].join('.');
const session={access_token:token,refresh_token:'fixture',token_type:'bearer',expires_at:expiry,user:{id:actor.id,email:actor.email,role:'authenticated',aud:'authenticated',app_metadata:{},user_metadata:{}}};
const record=(n,key,name,day,late=false)=>({id:uid(n),staff_key:key,staff_name:name,work_date:day,sign_in_at:day+(late?'T09:00:00Z':'T07:45:00Z'),sign_out_at:day+'T17:00:00Z',created_at:day+'T07:45:00Z',is_off_site_in:false,is_off_site_out:false});
const records=Array.from({length:990},(_,n)=>record(100+n,'fixture-'+n,'Other '+n,'2026-12-01'));
for(let n=0;n<10;n++)records.push(record(2000+n,'target','Fictional Target',`2026-12-${10+n}`));
for(let n=0;n<3;n++)records.push(record(2010+n,'target','Fictional Target',`2026-12-${29+n}`,true));
records.push(record(3000,'future','Future Fixture','2027-01-01'));
records.push(record(3001,'outside','Outside Fixture','2026-11-30'));
const notes=Array.from({length:1001},(_,n)=>({id:uid(5000+n),staff_key:'note-'+n,staff_name:'Other note',kind:'warning',reason:'Fictional note',work_date:'2026-12-01',created_at:'2026-12-01T10:00:00Z'}));
const policy={id:uid(9000),work_start_time:'08:00',work_end_time:'17:00',grace_minutes:0,work_days:[1,2,3,4,5],is_active:true,effective_from:'2026-01-01',created_at:'2026-01-01T00:00:00Z'};
const root='/dashboard/attendance/management';
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||'/tmp/chromium',args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
 try{
  for(const timezoneId of ['Africa/Accra','Pacific/Auckland']){
   const ctx=await browser.newContext({viewport:{width:390,height:844},timezoneId,serviceWorkers:'block',reducedMotion:'reduce'});
   const calls=[],writes=[];
   let fail='middle',noteFail=true;
   try{
    await ctx.addInitScript(({session})=>{localStorage.setItem('sb-127-auth-token',JSON.stringify(session));},{session});
    await ctx.routeWebSocket(url=>url.origin===api.replace('http:','ws:'),ws=>ws.close());
    await ctx.route('**/*',async route=>{
     const req=route.request(),url=new URL(req.url());
     if(url.origin===origin)return route.continue();
     if(url.origin!==api)return route.abort();
     const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
     if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
     const reply=(json,status=200,headers={})=>route.fulfill({json,status,headers:{...cors,...headers}});
     const table=url.pathname.split('/').at(-1);
     const q=url.searchParams,offset=Number(q.get('offset')||0),limit=Number(q.get('limit')||1000);
     const object=req.headers().accept?.includes('vnd.pgrst.object');
     const pageRows=(list,cap=137)=>{
      const rows=list.slice(offset,offset+Math.min(limit,cap));
      return object?reply(rows[0]||null):reply(rows,200,{'content-range':`${rows.length?offset+'-'+(offset+rows.length-1):'*'}/${list.length}`});
     };
     if(url.pathname==='/auth/v1/user')return reply(session.user);
     if(table==='has_permission')return reply(true);
     if(table==='attendance_site_visit_leave_dates')return pageRows([]);
     if(table==='profiles'&&req.method()==='PATCH'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
     if(req.method()!=='GET'){writes.push([req.method(),table]);return reply({message:'Fixture blocks writes'},405);}
     if(table==='profiles')return pageRows([actor]);
     if(table==='attendance_policy')return pageRows([policy]);
     if(table==='attendance_log'||table==='attendance_notes'){
      const filters=q.getAll('work_date'),from=filters.find(v=>v.startsWith('gte.'))?.slice(4),to=filters.find(v=>v.startsWith('lte.'))?.slice(4),exact=filters.find(v=>v.startsWith('eq.'))?.slice(3);
      const source=table==='attendance_log'?records:notes;
      if(exact)return pageRows(source.filter(r=>r.work_date===exact));
      if(!from||!to)return pageRows([]);
      assert.equal(q.get('order'),'work_date.asc,id.asc');
      assert.ok(req.headers().prefer?.includes('count=exact'));
      calls.push({table,from,to,offset});
      if(table==='attendance_log'&&((fail==='middle'&&offset>0)||fail==='first'))return reply({message:'Fictional history unavailable'},503);
      if(table==='attendance_notes'&&noteFail&&offset>0)return reply({message:'Fictional notes unavailable'},503);
      return pageRows(source.filter(r=>r.work_date>=from&&r.work_date<=to).sort((a,b)=>a.work_date.localeCompare(b.work_date)||a.id.localeCompare(b.id)));
     }
     return pageRows([]);
    });
    const page=await ctx.newPage();
    await page.clock.setFixedTime(instant);
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(origin+root,{timeout:120000});
    await expect(page.getByRole('heading',{name:'Attendance — Management'})).toBeVisible({timeout:60000});
    await expect(page.getByText('Recent attendance history could not be verified.')).toBeVisible({timeout:30000});
    await expect(page.getByText('Suggested praise',{exact:true})).toHaveCount(0);
    await expect(page.getByText('Suggested warning',{exact:true})).toHaveCount(0);
    assert.ok(calls.some(c=>c.table==='attendance_log'&&c.offset===137));
    fail='none';
    await page.getByRole('button',{name:'Retry records'}).click();
    await expect(page.getByText('1003',{exact:true})).toBeVisible({timeout:30000});
    await expect(page.getByText(/Attendance suggestions are hidden/)).toBeVisible();
    assert.ok(calls.some(c=>c.table==='attendance_notes'&&c.offset===137));
    noteFail=false;
    await page.getByRole('button',{name:'Retry suggestions'}).click();
    await expect(page.getByText('Suggested warning',{exact:true})).toHaveCount(1,{timeout:30000});
    await expect(page.getByText('Suggested praise',{exact:true})).toHaveCount(0);
    await expect(page.locator('textarea').first()).toHaveValue(/Late sign-in 3 of the last 10 working days/);
    assert.ok(calls.some(c=>c.table==='attendance_log'&&c.offset===959));
    fail='first';
    await page.goto(origin+root+'/records',{timeout:120000});
    await expect(page.getByText('Attendance history could not be verified. No partial records are shown.')).toBeVisible({timeout:30000});
    await expect(page.getByText('No matching records.')).toHaveCount(0);
    await expect(page.getByRole('button',{name:'Reset all records'})).toHaveCount(0);
    fail='none';
    await page.getByRole('button',{name:'Retry records'}).click();
    await expect(page.getByText('1003 records',{exact:true})).toBeVisible({timeout:30000});
    await page.getByPlaceholder('Search by name or date…').fill('Fictional Target');
    await expect(page.getByText('13 records',{exact:true})).toBeVisible();
    await page.getByRole('row').filter({hasText:'2026-12-31'}).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.clock.setFixedTime(new Date('2027-01-01T00:01:00Z'));
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
    await expect.poll(()=>calls.some(c=>c.table==='attendance_log'&&c.from==='2026-12-02'&&c.to==='2027-01-01'),{timeout:30000}).toBe(true);
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
    console.log(timezoneId,'1003 records; second-page failure suppressed suggestions, notes failure gated, 3 late punches warning, record correction detail and Ghana rollover verified');
   }finally{await ctx.close();}
  }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
