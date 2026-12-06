/** Run against a local Next app with NEXT_PUBLIC_SUPABASE_URL set to the
 * separate fixture origin below. All fixture API requests are intercepted. */
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');

const origin = process.env.PALMSTEAD_AUTH_ORIGIN || 'http://127.0.0.1:21641';
const api = process.env.PALMSTEAD_AUTH_API_ORIGIN || 'http://127.0.0.1:21642';
assert.equal(new URL(origin).hostname, '127.0.0.1');
assert.equal(new URL(api).hostname, '127.0.0.1');
assert.notEqual(origin, api);
const path = '/dashboard/site-visit-authorization';
const id = (n) => `b9300000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const uid = id(1);
const records = [
  { id:id(20), week_start:'2026-11-30', visit_date:'2026-12-06', status:'Finalized', approved_by_name:'Historical Reviewer', updated_at:'2026-12-06T14:00:00Z' },
  { id:id(21), week_start:'2026-11-30', visit_date:null, status:'Finalized', fuel_est:15 },
  { id:id(22), week_start:'2026-11-30', visit_date:'2026-12-02', status:'Open', updated_at:'2026-12-02T20:00:00Z', fuel_est:44.40 },
];
const expiry = Math.floor(Date.now() / 1000) + 3600;
const jwt = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ exp:expiry, sub:uid, role:'authenticated' })).toString('base64url'), 'fixture'].join('.');
const visits = [{ id:id(11), visit_date:'2026-12-06', name:'Fictional Sunday Client', agent_key:'lab-agent', agent_name:'Fictional Staff', contact:'000', deleted_at:null }];

(async () => {
  const pack = process.env.PALMSTEAD_CHROMIUM_MODULE ? (await import(process.env.PALMSTEAD_CHROMIUM_MODULE)).default : null;
  const browser = await chromium.launch({
    executablePath: pack ? await pack.executablePath() : process.env.PALMSTEAD_CHROMIUM_EXECUTABLE,
    args: pack ? [...pack.args,'--disable-background-networking'] : ['--no-sandbox','--disable-gpu','--disable-dev-shm-usage'],
  });
  try {
    for (const role of ['manager', 'agent']) {
      const profile = { id:uid, active:true, agent_key:`lab-${role}`, role, name:`Fictional ${role}`, email:`lab-${role}@example.test` };
      const session = {access_token:jwt, refresh_token:'local-only', token_type:'bearer', expires_in:3600, expires_at:expiry,
        user:{id:uid,role:'authenticated',email:profile.email,app_metadata:{},user_metadata:{},aud:'authenticated',created_at:'2026-01-01'}};
      const ctx = await browser.newContext({ viewport:{width: role==='manager'?1440:390,height:880}, timezoneId:'Pacific/Auckland', reducedMotion:'reduce', serviceWorkers:'block',acceptDownloads:true });
      let failWeek = true;
      let failSave = true;
      const calls = [];
      const forbiddenWrites = [];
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
          if(url.pathname==='/auth/v1/user') return reply(session.user);
          if(table==='has_permission') return reply(true);
          if(table==='downloads'&&req.method()==='POST') return reply(req.postDataJSON(),201);
          if(req.method()==='PATCH'&&table==='weekly_visit_forms'&&url.searchParams.get('id')===`eq.${id(22)}`){
            if (failSave) return reply({message:'Fixture refused this save'},400);
            const accepted = {...records.find((form)=>form.id===id(22)),...req.postDataJSON()};
            return reply([accepted]);
          }
          if(req.method()!=='GET') {forbiddenWrites.push(table);return reply({message:'Fixture blocks writes'},405);}
          const exact=(req.headers().prefer||'').includes('count=exact');
          const rows=(arr)=>reply(arr,200,{'content-range':`${arr.length ? `0-${arr.length-1}`:'*'}/${exact ? arr.length:'*'}`});
          if(table==='profiles') return req.headers().accept?.includes('vnd.pgrst.object') ? reply(profile) : rows([profile]);
          if(['site_visits','weekly_visit_forms','site_visit_legacy_cost_evidence'].includes(table)) {
            calls.push({table, query:new URLSearchParams(url.searchParams)});
          }
          if(table==='site_visits'){
            if (failWeek && url.searchParams.getAll('visit_date').length) return reply({message:'Fixture visit read unavailable'},500);
            return rows(visits);
          }
          if(table==='weekly_visit_forms'){
            const { searchParams:q } = url;
            const byID=q.get('id')?.slice(3), date=q.get('visit_date')?.slice(3), week=q.get('week_start')?.slice(3);
            return rows(records.filter((form)=>(!byID||form.id===byID)&&(!date||form.visit_date===date)&&(!week||form.week_start===week)));
          }
          return rows([]);
        });

        const page = await ctx.newPage();
        await page.route('**/trulander-logo.png', route => route.abort());
        await page.goto(origin + path + '?date=2026-12-06', {timeout:120000});
        await expect(page.getByRole('alert').filter({hasText:'Could not verify this week'})).toBeVisible({timeout:45000});
        await expect(page.getByRole('button',{name:'Download authorization form (PDF)'})).toHaveCount(0);
        assert.deepEqual(calls.filter(x=>x.table==='weekly_visit_forms').map(x=>x.query.get('visit_date')), ['eq.2026-12-06']);
        failWeek=false;
        await page.getByRole('button',{name:'Try again'}).click();
        await expect(page.getByText('Legacy actual unconfirmed')).toBeVisible();
        await expect(page.getByText('Fictional Sunday Client')).toBeVisible();
        const [download] = await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download authorization form (PDF)'}).click()]);
        assert.equal(download.suggestedFilename(),'SiteVisitAuth_2026-12-06.pdf');
        await expect(page.getByRole('status').filter({hasText:'PDF prepared. Check your downloads.'})).toBeVisible();
        assert.ok(calls.filter(x=>x.table==='site_visits').every(x=>x.query.getAll('visit_date').join(',')==='gte.2026-11-30,lte.2026-12-06'));

        if(role==='manager') {
          await page.getByRole('link',{name:/Open Management cost review/}).click();
          await expect(page.getByRole('heading',{name:'Cost review'})).toBeVisible();
          await page.getByRole('link',{name:/Review source evidence/}).click();
          await expect(page.getByRole('heading',{name:'Review weekly evidence'})).toBeVisible();
          await expect(page.getByText('No source documents have been added.',{exact:false})).toBeVisible();
          assert.ok(calls.some(x=>x.table==='weekly_visit_forms'&&x.query.get('id')===`eq.${id(21)}`));
          assert.ok(calls.some(x=>x.table==='site_visit_legacy_cost_evidence'&&x.query.get('legacy_form_id')===`eq.${id(21)}`));
          await page.getByRole('link',{name:'Review dated authorization'}).click();
          await expect(page.getByRole('button',{name:'Costs & approval'})).toHaveAttribute('aria-pressed','true');
          await expect(page.getByText('Legacy actual unconfirmed',{exact:false}).first()).toBeVisible();
        } else {
          await expect(page.getByRole('link',{name:/Open Management cost review/})).toHaveCount(0);
          await page.getByRole('button',{name:'Wed 2'}).click();
          await page.getByRole('button',{name:'Costs & approval'}).click();
          const fuel=page.getByRole('spinbutton',{name:/fuel/i});
          await expect(fuel).toHaveValue('44.4');
          await fuel.fill('45.50');
          const submit=page.getByRole('button',{name:'Save estimate'});
          await expect(page.getByRole('button',{name:'Download authorization form (PDF)'})).toBeDisabled();
          await submit.click();
          await expect(page.getByRole('alert').filter({hasText:'Fixture refused this save'})).toBeVisible();
          await expect(page.getByText('Estimate saved.',{exact:true})).toHaveCount(0);
          await expect(fuel).toHaveValue('45.50');
          failSave=false;
          await submit.click();
          await expect(page.getByRole('status').filter({hasText:'Estimate saved.'})).toBeVisible();
          await expect(fuel).toHaveValue('45.5');
          await expect(page.getByRole('button',{name:'Approve estimate'})).toHaveCount(0);
        }
        assert.deepEqual(forbiddenWrites,[]);
        console.log(`PASS: signed fictional ${role} authorization, scoped reads, recovery, PDF and role-specific workflow.`);
      } finally { await ctx.close(); }
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
