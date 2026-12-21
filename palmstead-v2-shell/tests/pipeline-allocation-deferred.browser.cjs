/* Run against a loopback Next server with a fictional Supabase URL/key.
 * Reads are fixtures and all attempted allocation writes are intercepted. */
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const origin = process.env.PALMSTEAD_PIPELINE_ORIGIN ?? 'http://127.0.0.1:21568';
const api = process.env.PALMSTEAD_PIPELINE_API ?? 'http://127.0.0.1:21569';
assert.equal(new URL(origin).hostname, '127.0.0.1');
assert.equal(new URL(api).hostname, '127.0.0.1');
assert.notEqual(origin, api);
const id = (n) => 'cd102010-1234-4abc-8010-' + String(n).padStart(12, '0');

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.PALMSTEAD_PIPELINE_CHROMIUM || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'],
  });
  try {
    for (const company of [false, true]) {
      for (const [i, size, amount] of [['70 × 70 ft', 33600], ['100 × 100 ft', 69000], ['Full Plot', 40000], ['Half Plot', 21000]].map(([s,a],i)=>[i,s,a])) {
        const deferred = i < 2;
        const owner = company ? 'company' : 'fixture-a';
        const who = { id: id(1), agent_key: 'fixture-a', name: 'Fictional Agent', role: company ? 'manager' : 'agent', active: true };
        const lead = { id: id(100+i), agent_key: owner, name: 'Fictional Client ' + i, date_added: '2026-12-19', stage: '4',
          plot_type: size, no_plots: i === 3 ? 0.5 : 1, grand_total: amount, amt_paid: amount,
          ...(deferred ? { sales_estate_key: 'nova-royal' } : {}) };
        const payment = { id: id(201), lead_id: lead.id, payment_date: '2026-12-20', amount, status: 'approved', receipt_number: 'RCT-FIXTURE' };
        const allocation = i === 1 ? [{ id: id(300), lead_id: lead.id, status: 'Cancelled', created_at: '2026-12-19' }] : [];
        const viewport = { width: i % 2 ? 390 : 320, height: 844 };
        const c = await browser.newContext({ viewport, serviceWorkers: 'block' });
        try {
          const exp = Math.floor(Date.now() / 1000) + 3600;
          const session = { access_token: ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({exp,sub:who.id,role:'authenticated'})).toString('base64url'),'fixture'].join('.'),
            refresh_token: 'fixture', expires_at: exp, expires_in: 3600, token_type: 'bearer',
            user: { id: who.id, aud: 'authenticated', app_metadata: {}, user_metadata: {}, email: 'a@example.test' } };
          await c.addInitScript(({session,who}) => {
            localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
            localStorage.setItem('palmstead_v2_session', JSON.stringify({ state: { profile: {key:who.agent_key,name:who.name,role:who.role,active:true} }, version: 0 }));
          }, {session,who});
          await c.routeWebSocket((u) => u.port === new URL(api).port, (ws) => ws.close());
          let writes = 0;
          await c.route('**/*', async (route) => {
            const req = route.request(), u = new URL(req.url());
            if (u.origin === origin) return ['GET','HEAD'].includes(req.method()) ? route.continue() : route.abort();
            if (u.origin !== api) return route.abort();
            const headers = { 'access-control-allow-origin': origin, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS', 'access-control-expose-headers': 'content-range' };
            const send = (json,status=200) => route.fulfill({status,headers,json});
            if(req.method()==='OPTIONS') return route.fulfill({status:204,headers});
            if(u.pathname==='/auth/v1/user') return send(session.user);
            const table = u.pathname.split('/').at(-1);
            if(table==='has_permission') return send(company);
            if(table==='profiles' && req.method()==='PATCH') return route.fulfill({status:204,headers});
            if(!['GET','HEAD'].includes(req.method())) {
              if (/allocat/.test(table)) writes++;
              return send({message:'Fixture write intercepted'},405);
            }
            const cfg = {id:1,allocation_threshold_pct:30};
            if(table==='app_config' && req.headers().accept?.includes('vnd.pgrst.object')) return send(cfg);
            const collection = ({ app_config:[cfg], leads:[lead], profiles:[who], payments:[payment], allocation_requests:allocation })[table] ?? [];
            headers['content-range'] = collection.length ? '0-'+(collection.length-1)+'/'+collection.length : '*/0';
            return send(collection);
          });
          const p = await c.newPage();
          await p.goto(`${origin}/dashboard/${company ? 'company-leads' : 'pipeline'}/${lead.id}`, {timeout:120000});
          await expect(p.getByRole('heading',{name:lead.name,exact:true})).toBeVisible({timeout:25000});
          await expect(p.getByText('100% collected',{exact:true})).toBeVisible();
          await p.getByRole('tab',{name:'Payments',exact:true}).click();
          await expect(p.getByTitle('Download receipt',{exact:true})).toBeVisible();
          await p.getByRole('tab',{name:'Visits & allocation',exact:true}).click();
          const action = p.getByRole('button',{name:'Request Allocation',exact:true});
          if(deferred) {
            await expect(p.getByText('Allocation is not available for this plot size yet. No plot has been reserved.',{exact:true})).toBeVisible();
            await expect(action).toHaveCount(0);
            await expect(p.getByText(/eligible to request allocation/i)).toHaveCount(0);
            if(i===1) await expect(p.getByText('A previous allocation request was cancelled.',{exact:true})).toBeVisible();
            assert.equal(writes,0);
          } else {
            await expect(action).toBeEnabled();
            await expect(p.getByText(/eligible to request allocation/i)).toBeVisible();
          }
          console.log(company ? 'Company Leads' : 'Personal Pipeline', size, viewport.width, 'passed');
        } finally { await c.close(); }
      }
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
