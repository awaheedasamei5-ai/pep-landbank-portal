/**
 * Synthetic signed browser check. Run against a local Next server built with
 * NEXT_PUBLIC_SUPABASE_URL pointing to the separate fixture origin below.
 * The browser intercepts the fixture API and never opens a real database.
 */
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const origin = process.env.PALMSTEAD_REPORT_ORIGIN || 'http://127.0.0.1:21631';
const api = process.env.PALMSTEAD_REPORT_API_ORIGIN || 'http://127.0.0.1:21632';
const reportPath = '/dashboard/site-visits/reports?from=2026-11-01&to=2026-11-30';
assert.equal(new URL(origin).hostname, '127.0.0.1');
assert.equal(new URL(api).hostname, '127.0.0.1');
assert.notEqual(origin, api);
const id = (n) => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const uid = id(1);
const expiry = Math.floor(Date.now() / 1000) + 3600;
const jwt = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ exp: expiry, sub: uid, role: 'authenticated' })).toString('base64url'), 'fixture'].join('.');
const account = (key, name, role = 'agent') => ({ id: uid, agent_key: key, name, role, active: true, email: `${key}@example.test` });
const staff = account('lab-a', 'Fictional Staff A');
const other = account('lab-b', 'Fictional Staff B');
const manager = account('lab-m', 'Fictional Manager', 'manager');
const visits = Array.from({length: 55}, (_, i) => ({
  id:id(100+i), agent_key:staff.agent_key, agent_name:staff.name,
  name:`Fixture client ${String(i+1).padStart(2,'0')}`, site:'Fictional Site',
  visit_date:'2026-11-12', attended:true, feedback_after:'Fixture notes',
  lead_id:i===0 ? id(9000):null, client_pool:'personal',
})).concat({
  id:id(155), agent_key:other.agent_key, agent_name:other.name, name:'Colleague only visit',
  site:'Other Fictional Site', visit_date:'2026-11-12', attended:false, lead_id:null, client_pool:'personal',
},{
  id:id(156), agent_key:staff.agent_key, agent_name:staff.name, name:'Company only fixture visit',
  site:'Fictional Site', visit_date:'2026-11-12', attended:true, lead_id:null, client_pool:'company',
});
const payments = Array.from({length:1001}, (_, n)=>({
  id:id(10000+n), lead_id:id(9000), amount:n===1000?50.75:1, payment_date:'2026-11-13',
}));

(async () => {
  const work = await mkdtemp(join(tmpdir(), 'palmstead-report-download-'));
  const executablePath = process.env.PALMSTEAD_CHROMIUM_MODULE
    ? await (await import(process.env.PALMSTEAD_CHROMIUM_MODULE)).default.executablePath()
    : process.env.PALMSTEAD_CHROMIUM_EXECUTABLE;
  const browser = await chromium.launch({ executablePath, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'] });
  try {
    for (const profile of [staff,manager]) {
      const session = { access_token:jwt, refresh_token:'local-only', token_type:'bearer', expires_in:3600, expires_at:expiry,
        user:{id:uid,role:'authenticated',email:profile.email,app_metadata:{},user_metadata:{},aud:'authenticated',created_at:'2026-01-01'} };
      const ctx = await browser.newContext({viewport:{width:profile===manager?1440:375,height:880}, reducedMotion:'reduce', serviceWorkers:'block', acceptDownloads:true});
      const calls = [];
      const writes = [];
      let fail = profile===staff;
      let restore = () => {};
      const initialHold = new Promise((resolve)=>{restore=resolve;});
      try {
        await ctx.addInitScript(({session,profile})=>{
          localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
          localStorage.setItem('palmstead_v2_session',JSON.stringify({state:{profile},version:0}));
        },{session,profile:{key:profile.agent_key,name:profile.name,role:profile.role,active:true}});
        await ctx.routeWebSocket((url)=>url.hostname==='127.0.0.1'&&url.port===new URL(api).port, (ws)=>ws.close());
        await ctx.route('**/*',async route=>{
          const req=route.request(), url=new URL(req.url());
          if(url.origin===origin) return route.continue();
          if(url.origin!==api) return route.abort();
          const cors={'access-control-allow-origin':origin,'access-control-allow-headers':'*','access-control-allow-methods':'GET,POST,PATCH,OPTIONS','access-control-expose-headers':'content-range'};
          if(req.method()==='OPTIONS') return route.fulfill({status:204,headers:cors});
          const reply=(json,status=200,headers={})=>route.fulfill({status,headers:{...cors,...headers},json});
          const table=url.pathname.split('/').at(-1);
          if(req.method()==='PATCH'&&table==='profiles'&&Object.keys(req.postDataJSON()??{}).join()==='last_seen_at') return route.fulfill({status:204,headers:cors});
          if(url.pathname==='\/auth/v1/user') return reply(session.user);
          if(url.pathname==='/rest/v1/rpc/has_permission') return reply(true);
          if(req.method()!=='GET') {writes.push(table);return reply({message:'Fixture blocks writes'},405);}
          const offset=Number(url.searchParams.get('offset')||0);
          const limit=Number(url.searchParams.get('limit')||1000);
          const exact=(req.headers().prefer||'').includes('count=exact');
          const pageRows=(rows)=>{
            const page=rows.slice(offset,offset+limit);
            return reply(page,200,{'content-range':`${page.length ? `${offset}-${offset+page.length-1}`:'*'}/${exact ? rows.length:'*'}`});
          };
          if(table==='profiles') return req.headers().accept?.includes('vnd.pgrst.object') ? reply(profile) :
            pageRows(url.searchParams.has('id')||url.searchParams.has('email')?[profile]:[staff,other]);
          if(table==='site_visits'){
            await initialHold;
            const recordId=url.searchParams.get('id')?.replace(/^eq\./,'');
            if(recordId) return pageRows(visits.filter((row)=>row.id===recordId&&(profile===manager||row.agent_key===staff.agent_key)));
            calls.push({table,offset,exact,order:url.searchParams.get('order'),scope:url.searchParams.get('agent_key')});
            return pageRows(url.searchParams.getAll('visit_date').some((value)=>value.startsWith('lte.2026-10'))?[]:profile===staff?visits.filter((row)=>row.agent_key===staff.agent_key):visits);
          }
          if(table==='payments'){
            calls.push({table,offset,exact,order:url.searchParams.get('order')});
            if(fail&&offset===1000) return reply({message:'Fixture payment second page unavailable'},500);
            return pageRows(payments);
          }
          if(table==='site_visit_cost_allocations'){
            const wanted=url.searchParams.get('visit_id')??'';
            return pageRows([{visit_id:id(100),agent_key:'lab-a',lead_id:id(9000),charge_pool:'personal',charge_agent_key:'lab-a',amount:25},
              {visit_id:id(156),agent_key:'lab-a',lead_id:null,charge_pool:'company',charge_agent_key:null,amount:75}].filter(row=>wanted.includes(row.visit_id)));
          }
          if(table==='leads') return pageRows([{id:id(9000),agent_key:'lab-a'}]);
          return pageRows([]);
        });

        const page=await ctx.newPage();
        const errors=[];
        const chartWarnings=[];
        page.on('console',(message)=>{ if(message.text().includes('of chart should be greater than 0')) chartWarnings.push(message.text()); });
        page.on('pageerror',(error)=>errors.push(error.message));
        await page.goto(origin+reportPath,{timeout:120000});
        const exportButton=page.getByRole('button',{name:'Download selected PDF sections'});
        await expect(exportButton).toBeDisabled();
        await expect(page.getByText('Loading site visits and report evidence…')).toBeVisible();
        restore();
        if(profile===staff){
          await expect(page.getByRole('alert').filter({hasText:'Could not verify the report'})).toContainText('Fixture payment second page unavailable',{timeout:30000});
          await expect(exportButton).toBeDisabled();
          await expect(page.getByText('Approved cash after visit')).toHaveCount(0);
          fail=false;
          await page.getByRole('button',{name:'Retry report'}).click();
        }
        await expect(exportButton).toBeEnabled({timeout:30000});
        await expect(page.getByText('GHS 1,050.75',{exact:true}).first()).toBeVisible();
        await expect(page.locator('svg.recharts-surface').first()).toBeVisible();
        assert.deepEqual(chartWarnings,[]);
        const range=page.getByRole('navigation',{name:'Visit register pages'});
        await expect(range).toContainText(profile===manager?'1–50 of 57 visits':'1–50 of 55 visits');
        const register=page.getByRole('table',{name:'Visit register'});
        await expect(register.getByText('Fixture client 55',{exact:true})).toHaveCount(0);
        await range.getByRole('button',{name:'Next'}).click();
        await expect(register.getByRole('link',{name:'Fixture client 55',exact:true})).toBeVisible();
        await expect(register.getByText('Colleague only visit',{exact:true})).toHaveCount(profile===manager?1:0);
        await expect(register.getByText('Company only fixture visit',{exact:true})).toHaveCount(profile===manager?1:0);
        if(profile===manager){
          const ownership=page.getByRole('table',{name:'Visit ownership comparison'});
          await expect(ownership.getByRole('row').filter({hasText:'Company Leads'})).toHaveCount(1);
          await expect(page.getByRole('row').filter({hasText:'Company Leads'}).filter({hasText:'GHS 75.00'})).toHaveCount(1);
        }
        await page.getByLabel('Compare previous equal-length period').check();
        await expect(exportButton).toBeEnabled({timeout:30000});

        const afterClick=page.waitForEvent('download');
        await exportButton.click();
        const download=await afterClick;
        const filename=join(work, `${profile.agent_key}.pdf`);
        await download.saveAs(filename);
        await expect(page.getByText('PDF ready. Your browser was asked to download it.')).toBeVisible();
        assert.equal(download.suggestedFilename(),'Palmstead-site-visits-2026-11-01-to-2026-11-30.pdf');
        const content=execFileSync('pdftotext',['-layout',filename,'-'],{encoding:'utf8'});
        for(const s of ['1,050.75','Fixture client 01','Fixture client 55','Previous equal-length period']) assert.ok(content.includes(s),s);
        assert.equal(content.includes('Colleague only visit'),profile===manager);
        assert.equal(content.includes('Company only fixture visit'),profile===manager);
        assert.equal(content.includes('Authorization and logistics'),profile===manager);
        assert.ok(calls.some((c)=>c.table==='payments'&&c.offset===0&&c.exact&&c.order==='id.asc'));
        assert.ok(calls.some((c)=>c.table==='payments'&&c.offset===1000&&!c.exact));
        assert.ok(calls.some((c)=>c.table==='site_visits'&&c.order==='visit_date.desc,id.asc'&&(profile===manager?!c.scope:c.scope==='eq.lab-a')));
        assert.deepEqual(writes,[]);
        assert.deepEqual(errors,[]);
        const dimensions=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,content:document.documentElement.scrollWidth}));
        assert.equal(dimensions.content,dimensions.viewport);
        await page.evaluate(()=>{ window.siteVisitReportTestMarker=true; });
        await register.getByRole('link',{name:'Fixture client 55',exact:true}).click();
        await expect(page.getByRole('heading',{name:'Fixture client 55',exact:true})).toBeVisible({timeout:20000});
        assert.equal(new URL(page.url()).pathname,'/dashboard/site-visits/'+id(154));
        assert.equal(await page.evaluate(()=>window.siteVisitReportTestMarker),true);
        console.log(`PASS ordinary Reports: ${profile.role}, ${profile===manager?1440:375}px, loading + full-payment pagination + register pagination + real downloaded PDF${profile===staff?' + failed-read/Retry':''}`);
      } finally {
        restore();
        await ctx.close();
      }
    }
  } finally {
    await browser.close();
    await rm(work,{recursive:true,force:true});
  }
})().catch((error)=>{console.error(error);process.exitCode=1;});
