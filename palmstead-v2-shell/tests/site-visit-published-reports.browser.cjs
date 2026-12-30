// Local-only phone-sized route test. All external requests are blocked.
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const { jsPDF } = require('jspdf');
const { readFile } = require('node:fs/promises');
const origin = process.env.PALMSTEAD_REPORT_ORIGIN || 'http://127.0.0.1:21681';
const api = process.env.PALMSTEAD_REPORT_API_ORIGIN || 'http://127.0.0.1:21682';
assert.equal(new URL(origin).hostname,'127.0.0.1');
assert.equal(new URL(api).hostname,'127.0.0.1');
const routePath = '/dashboard/site-visits/experience/reports';
const date = new Date().toISOString().slice(0,10);
const id = n => `b0000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const uid = id(1);
const expiry = Math.floor(Date.now()/1000)+3600;
const jwt = ['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({exp:expiry,sub:uid,role:'authenticated'})).toString('base64url'),'fixture'].join('.');
const reports = Array.from({length:1001},(_,n)=>{
  const visit_date = new Date(Date.parse(date+'T00:00:00Z')-n*86400000).toISOString().slice(0,10);
  return {id:id(99+n),visit_date,status:'sent',sent_at:visit_date+'T12:00:00Z',scheduled_client_count:n===1000?7:1,report_pdf_path:n===1000?'fixture/original.pdf':`fixture/${n}.pdf`};
});
const report=reports.at(-1);
const draft={id:id(9999),visit_date:new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10),status:'draft',sent_at:null,scheduled_client_count:0,report_pdf_path:null};
const doc = new jsPDF(); doc.text('Fictional archived original',15,15);
const pdf = Buffer.from(doc.output('arraybuffer'));

(async() => {
  const browser = await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking']});
  try {
    for(const mode of ['viewer','denied','manager']){
      const profile = {id:uid,agent_key:'lab-'+mode,name:'Fictional '+mode,role:mode==='manager'?'manager':'agent',active:true,email:mode+'@example.test'};
      const session={access_token:jwt,refresh_token:'local-only',token_type:'bearer',expires_in:3600,expires_at:expiry,user:{id:uid,role:'authenticated',email:profile.email,app_metadata:{},user_metadata:{},aud:'authenticated',created_at:'2026-01-01'}};
      const ctx=await browser.newContext({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block',acceptDownloads:true});
      const calls=[],writes=[],logCalls=[];
      let allow=mode!=='denied', listFail=mode==='viewer', exactMode='normal', revokeOnStorage=false, feedbackFail=true;
      const feedbackTables=['site_visits','site_visit_experience_invites','site_visit_experience_submissions'];
      try{
        await ctx.addInitScript(({session,profile})=>{
          localStorage.setItem('sb-127-auth-token',JSON.stringify(session));
          localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile},version:0}));
        },{session,profile:{key:profile.agent_key,name:profile.name,role:profile.role,active:true}});
        await ctx.routeWebSocket(url=>url.origin===api.replace('http:','ws:'),ws=>ws.close());
        await ctx.route('**/*',async route=>{
          const req=route.request(),url=new URL(req.url());
          if(url.origin===origin)return route.continue();
          if(url.origin!==api)return route.abort();
          const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
          if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:cors});
          const reply=(json,status=200,headers={})=>route.fulfill({json,status,headers:{...cors,...headers}});
          const table=url.pathname.split('/').at(-1);
          if(url.pathname==='/auth/v1/user')return reply(session.user);
          if(url.pathname==='/rest/v1/rpc/has_permission'){
            const perm=req.postDataJSON().p_key; calls.push(['permission',perm]);
            return reply(perm==='site_visit_experience.view_reports'?allow:perm==='site_visit_experience.manage_reports'?mode==='manager':true);
          }
          if(req.method()==='PATCH'&&table==='profiles'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at')return route.fulfill({status:204,headers:cors});
          if(url.pathname.includes('/storage/v1/object/')&&url.pathname.endsWith('/sve-reports/fixture/original.pdf')){
            calls.push(['storage',url.pathname]);
            if(revokeOnStorage)allow=false;
            return route.fulfill({status:200,headers:{...cors,'content-type':'application/pdf'},body:pdf});
          }
          if(req.method()==='POST'&&table==='downloads'){logCalls.push(req.postDataJSON());return reply([],201);}
          if(req.method()!=='GET'){writes.push([req.method(),table]);return reply({message:'Fixture blocks writes'},405);}
          const pageRows=rows=>reply(rows,200,{'content-range':`${rows.length?'0-'+(rows.length-1):'*'}/${rows.length}`});
          if(table==='profiles')return req.headers().accept?.includes('vnd.pgrst.object')?reply(profile):pageRows([profile]);
          if(feedbackTables.includes(table)){
            calls.push(['feedback',table]);
            if(feedbackFail)return reply({message:'Fictional feedback archive outage'},503);
            if(table==='site_visits')return pageRows([
              {id:id(7001),visit_date:report.visit_date,deleted_at:null,name:'Published fixture client'},
              {id:id(7002),visit_date:draft.visit_date,deleted_at:null,name:'Draft fixture client'},
              {id:id(7003),visit_date:new Date(Date.parse(draft.visit_date+'T00:00:00Z')+86400000).toISOString().slice(0,10),deleted_at:null,name:'New fixture client'},
            ]);
            return pageRows([]);
          }
          if(table==='sve_day_report_index'){
            const q=url.searchParams;
            const offset=Number(q.get('offset')||0),limit=Number(q.get('limit')||250);
            calls.push(['list',offset,limit]);
            assert.equal(q.get('select'),'id,visit_date,status,sent_at,report_pdf_path,scheduled_client_count');
            assert.equal(q.get('order'),'visit_date.desc,id.asc');
            assert.ok(req.headers().prefer?.includes('count=exact'));
            assert.equal(q.get('status'),mode==='viewer'?'eq.sent':null);
            if(listFail&&offset>0)return reply({message:'Fictional second-page outage'},503);
            const visible=mode==='viewer'?reports:[draft,...reports];
            const page=visible.slice(offset,offset+Math.min(137,limit));
            return reply(page,200,{'content-range':`${page.length?offset+'-'+(offset+page.length-1):'*'}/${visible.length}`});
          }
          if(table==='sve_day_reports'){
            const selected=url.searchParams.get('id');
            calls.push([selected?'exact':'list',url.searchParams.toString()]);
            if(selected){
              assert.equal(selected,'eq.'+report.id);assert.equal(url.searchParams.get('status'),'eq.sent');
              assert.equal(url.searchParams.get('select'),'id,visit_date,report_pdf_path');
              return pageRows(exactMode==='missing'?[]:exactMode==='mismatch'?[{...report,id:id(100)}]:[report]);
            }
            throw new Error('Unexpected full day-report read');
          }
          if(table==='weekly_visit_forms')calls.push(['form',url.searchParams.toString()]);
          return pageRows([]);
        });
        const page=await ctx.newPage();
        await page.clock.setFixedTime(new Date(date+'T23:00:00Z'));
        const errors=[];page.on('pageerror',e=>errors.push(e.message));
        await page.goto(origin+routePath,{timeout:120000});
        try { await expect(page.getByRole('heading',{name:'Site Visit Experience'})).toBeVisible({timeout:60000}); } catch(e) { console.log({calls,writes,errors,body:await page.locator('body').innerText()}); throw e; }
        if(mode==='denied'){
          await expect(page.getByText('Day reports are restricted for this account.',{exact:false})).toBeVisible({timeout:30000});
          assert.equal(calls.some(c=>['list','feedback','exact','storage'].includes(c[0])),false);
          console.log('denied: no report, feedback or storage reads');
          continue;
        }
        if(mode==='viewer'){
          await expect(page.getByText('Day reports could not be loaded.')).toBeVisible({timeout:30000});
          await expect(page.getByRole('region',{name:'Published reports'})).toHaveCount(0);
          assert.ok(calls.some(c=>c[0]==='list'&&c[1]===137));
          listFail=false;await page.getByRole('button',{name:'Retry',exact:true}).click();
          await expect(page.getByRole('region',{name:'Published reports'})).toBeVisible({timeout:30000});
          assert.equal(calls.some(c=>c[0]==='feedback'),false);
          await expect(page.getByRole('button',{name:'Review',exact:true})).toHaveCount(0);
          await page.goto(origin+routePath+'?date='+date);
          await expect(page.getByText('Management assigns day-report editing in Staff access.')).toBeVisible({timeout:30000});
          await page.getByRole('button',{name:'Back to published reports'}).click();
          await expect(page.getByRole('region',{name:'Published reports'})).toBeVisible();
        }else{
          await expect(page.getByText('Site visits and feedback could not be loaded.')).toBeVisible({timeout:30000});
          await page.getByRole('button',{name:/^Published/}).click();
          await expect(page.getByRole('region',{name:'Published reports'})).toBeVisible();
          feedbackFail=false;
          await page.getByRole('button',{name:/^To prepare/}).click();
          const work=page.getByRole('region',{name:'Reports to prepare'});
          await expect(work.or(page.getByRole('button',{name:'Retry',exact:true}))).toBeVisible({timeout:30000});
          if(await page.getByRole('button',{name:'Retry',exact:true}).isVisible()) await page.getByRole('button',{name:'Retry',exact:true}).click();
          await expect(work).toBeVisible({timeout:30000});
          await work.getByRole('button',{name:'All time'}).click();
          await expect(work.getByRole('button',{name:'Continue',exact:true})).toHaveCount(1);
          await expect(work.getByRole('button',{name:'Build report',exact:true})).toHaveCount(1);
          await expect(work.getByText('2 shown',{exact:true})).toBeVisible();
          await page.getByRole('button',{name:/^Published/}).click();
          await expect(page.getByRole('region',{name:'Published reports'})).toBeVisible();
          console.log('manager work list preserves one draft and one new day, excludes the existing published day');
        }
        const priorFeedback=calls.filter(c=>c[0]==='feedback').length;
        const section=page.getByRole('region',{name:'Published reports'});
        await expect(section.getByText(/of 1001 total/)).toBeVisible({timeout:30000});
        assert.ok(calls.some(c=>c[0]==='list'&&c[1]===959),'Must fetch the final page beyond the API cap');
        await section.getByRole('button',{name:'Day',exact:true}).click();
        await section.locator('input[type=date]').fill(report.visit_date);
        await expect(section.getByText('7 scheduled clients',{exact:false})).toBeVisible();
        await expect(section.getByText('1 shown of 1001 total')).toBeVisible();
        const download=section.getByRole('button',{name:'Download',exact:true});
        await expect(download).toBeEnabled({timeout:30000});
        const original=page.waitForEvent('download');
        await download.click();
        const saved=await original;
        assert.equal(saved.suggestedFilename(),`SVE_Report_${report.visit_date}.pdf`);
        assert.deepEqual(await readFile(await saved.path()),pdf);
        await expect(download).toBeEnabled();
        const priorStorage=calls.filter(c=>c[0]==='storage').length;
        exactMode='missing';await download.click();
        await expect(section.getByRole('alert')).toBeVisible();
        assert.equal(calls.filter(c=>c[0]==='storage').length,priorStorage);
        exactMode='mismatch';await download.click();
        await expect(section.getByRole('alert')).toBeVisible();
        assert.equal(calls.filter(c=>c[0]==='storage').length,priorStorage);
        exactMode='normal';revokeOnStorage=true;
        let unexpected=0;page.on('download',()=>unexpected++);
        await download.click();
        await expect(section.getByRole('alert')).toBeVisible();
        assert.equal(unexpected,0);
        assert.equal(calls.some(c=>c[0]==='form'),false);
        assert.equal(calls.filter(c=>c[0]==='feedback').length,priorFeedback,'Published must not restart unrelated feedback reads');
        if(mode==='viewer')assert.equal(calls.some(c=>c[0]==='feedback'),false);
        assert.deepEqual(writes,[]);
        assert.deepEqual(errors,[]);
        console.log(mode,'1001 visible summaries; oldest saved seven-client report and original PDF byte match; missing, wrong ID and revoked access blocked; feedback/form counts',calls.filter(c=>c[0]==='feedback').length,calls.filter(c=>c[0]==='form').length);
      }finally{await ctx.close();}
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
