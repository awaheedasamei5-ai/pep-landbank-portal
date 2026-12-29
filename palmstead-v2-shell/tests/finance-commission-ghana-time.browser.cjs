/* Actual Commission screen and PDF on phone-sized Chromium, using only a
 * loopback Next server and intercepted synthetic data. No live account. */
const assert = require('node:assert/strict');
const { chromium, expect } = require('@playwright/test');
const { execFileSync } = require('node:child_process');
const origin = new URL(process.env.COMMISSION_ORIGIN || 'http://127.0.0.1:21922').origin;
const api = new URL(process.env.COMMISSION_API || 'http://127.0.0.1:21923').origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
assert.equal(new URL(api).hostname, '127.0.0.1');
assert.notEqual(origin, api);
const profile = { id: 'c1000000-0000-4000-8000-000000000001', agent_key: 'fixture-manager', name: 'Fictional Manager', email: 'fixture@example.test', role: 'manager', active: true };
const row = { agent_key: 'fixture', agent_name: 'Fictional Agent', personal: 1200.25, pool_share: 300.50, total: 1500.75,
  is_pool_eligible: true, pool_total: 600.99, eligible_count: 2 };

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.COMMISSION_CHROMIUM || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'] });
  try {
    for (const timezoneId of ['Africa/Accra', 'America/New_York', 'Pacific/Auckland']) {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, timezoneId, serviceWorkers: 'block', acceptDownloads: true });
      const rpcMonths = [], otherWrites = [];
      const expires = Math.floor(Date.parse('2027-12-01T00:00:00Z') / 1000);
      const session = { access_token: ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ exp: expires, sub: profile.id, role: 'authenticated' })).toString('base64url'), 'local-only'].join('.'),
        refresh_token: 'local-only', token_type: 'bearer', expires_in: 86400, expires_at: expires,
        user: { id: profile.id, email: profile.email, role: 'authenticated', app_metadata: {}, user_metadata: {}, aud: 'authenticated' } };
      await context.addInitScript(({ session, profile }) => {
        localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
        localStorage.setItem('palmstead_v2_session', JSON.stringify({ state: { profile: { key: profile.agent_key, name: profile.name, role: profile.role, active: true } }, version: 0 }));
      }, { session, profile });
      await context.routeWebSocket(url => url.hostname === '127.0.0.1' && url.port === new URL(api).port, ws => ws.close());
      await context.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin === origin) return ['GET', 'HEAD'].includes(req.method()) ? route.continue() : route.abort();
        if (url.origin !== api) return route.abort();
        const headers = { 'access-control-allow-origin': origin, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS,PATCH', 'access-control-expose-headers': 'content-range' };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        const json = (value, status = 200) => route.fulfill({ status, headers: { ...headers, 'content-range': Array.isArray(value) && value.length ? '0-' + (value.length - 1) + '/' + value.length : '*/0' }, json: value });
        if (url.pathname === '/auth/v1/user') return json(session.user);
        const table = url.pathname.split('/').at(-1);
        if (table === 'profiles') return req.method() === 'PATCH' ? route.fulfill({ status: 204, headers }) : json([profile]);
        if (table === 'app_config') return json({ quote_company_name: 'Fictional Company', receipt_logo_image: null });
        if (table === 'has_permission') return json(true);
        if (table === 'get_commission_breakdown') {
          const body = req.postDataJSON();
          assert.equal(body.p_agent_key, null);
          rpcMonths.push(body.p_month);
          return json([row]);
        }
        if (table === 'download_log' && req.method() === 'POST') return json({});
        if (req.method() !== 'GET') { otherWrites.push(table); return json({ message: 'Fixture blocks unrelated changes' }, 405); }
        return json([]);
      });
      const page = await context.newPage();
      try {
        await page.clock.setFixedTime(new Date('2026-12-31T23:55:00Z'));
        await page.goto(origin + '/dashboard/finance?tab=commission', { timeout: 120000 });
        await expect(page.getByText('Payable 2026-12-15', { exact: true })).toBeVisible({ timeout: 90000 });
        const arrows = () => page.getByText(/^Payable \d{4}-\d{2}-15$/).locator('../..');
        const prev = () => arrows().locator('button:has(svg.lucide-chevron-left)');
        const next = () => arrows().locator('button:has(svg.lucide-chevron-right)');
        await expect(next()).toBeDisabled();
        await prev().click();
        await expect(page.getByText('Payable 2026-11-15', { exact: true })).toBeVisible();
        await page.clock.setFixedTime(new Date('2027-01-01T00:05:00Z'));
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(page.getByText('Payable 2026-11-15', { exact: true })).toBeVisible();
        await next().click();
        await expect(page.getByText('Payable 2026-12-15', { exact: true })).toBeVisible();
        await next().click();
        await expect(page.getByText('Payable 2027-01-15', { exact: true })).toBeVisible();
        await expect(next()).toBeDisabled();
        await expect.poll(() => rpcMonths.at(-1)).toBe('2026-12');
        const fileEvent = page.waitForEvent('download');
        await page.getByRole('button', { name: 'Download report' }).click();
        const file = await fileEvent;
        assert.equal(file.suggestedFilename(), 'Commission_2026-12.pdf');
        const text = execFileSync('pdftotext', ['-layout', await file.path(), '-'], { encoding: 'utf8' });
        assert.match(text, /01\/01\/2027/);
        assert.match(text, /01 Jan 2027, 00:05/);
        assert.match(text, /December 2026.*payable 2027-01-15/i);
        assert.match(text, /GHS 1,500\.75/);
        assert.ok(rpcMonths.includes('2026-11') && rpcMonths.includes('2026-10'));
        await page.reload();
        await expect(page.getByText('Payable 2027-01-15', { exact: true })).toBeVisible({ timeout: 40000 });
        await expect(next()).toBeDisabled();
        assert.ok(!otherWrites.some(x => /commission|payment|payroll|send-sms/i.test(x)));
        console.log('PASS Commission', timezoneId, 'Ghana month, historical selection, exact PDF');
      } catch (err) {
        console.error((await page.locator('body').innerText().catch(() => '')).slice(0, 2500), rpcMonths, otherWrites);
        throw err;
      } finally { await context.close(); }
    }
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
