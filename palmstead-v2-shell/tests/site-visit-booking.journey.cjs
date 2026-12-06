/* Run the app with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:21569 and
 * NEXT_PUBLIC_SUPABASE_ANON_KEY=fictional-only (no .env/live config).
 * Start Next on 127.0.0.1:21568. Run this file with node and a Playwright
 * Chromium install, or set BOOKING_CHROMIUM to a Chromium executable.
 * All test data, writes and SMS are intercepted; no backend is contacted.
 */
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

const origin = 'http://127.0.0.1:21568';
const api = 'http://127.0.0.1:21569';
const path = '/dashboard/site-visits';
const uid = 'b0000000-0000-4000-8000-000000000001';
const visitId = 'b0000000-0000-4000-8000-000000000002';
const expires = Math.floor(Date.now() / 1000) + 3600;
const jwt = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ exp: expires, sub: uid, role: 'authenticated' })).toString('base64url'), 'local-only'].join('.');
const profile = { id: uid, agent_key: 'lab-a', name: 'Fictional Staff', role: 'agent', active: true, email: 'lab-a@example.test' };
const session = { access_token: jwt, refresh_token: 'fixture-only', token_type: 'bearer', expires_in: 3600, expires_at: expires, user: { id: uid, role: 'authenticated', email: profile.email, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-01-01' } };
const visit = { id: visitId, agent_key: profile.agent_key, agent_name: profile.name, name: 'Fictional Client', contact: '0000000000', site: 'Fictional site', visit_date: '2026-01-03', status: 'Pending', created_at: '2026-01-02T08:00:00Z' };

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.BOOKING_CHROMIUM || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'],
  });
  async function scenario({ mode, detail = false, reducedMotion = false }, run) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: reducedMotion ? 'reduce' : 'no-preference', serviceWorkers: 'block' });
    const calls = { booking: 0, sms: [], attendance: 0 };
    let didAttend;
    let responseRelease, directoryRelease;
    const firstResponse = new Promise((resolve) => { responseRelease = resolve; });
    const directory = new Promise((resolve) => { directoryRelease = resolve; });
    await context.addInitScript(({ session, profile }) => {
      localStorage.setItem('sb-127-auth-token', JSON.stringify(session));
      localStorage.setItem('palmstead_v2_session', JSON.stringify({ state: { profile: { key: profile.agent_key, name: profile.name, role: profile.role, active: true } }, version: 0 }));
    }, { session, profile });
    // Suppress fixture Supabase realtime without interrupting Next's dev transport.
    await context.routeWebSocket((url) => url.hostname === '127.0.0.1' && url.port === new URL(api).port, (socket) => socket.close());
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === origin) return ['GET', 'HEAD'].includes(request.method()) ? route.continue() : route.abort();
      if (url.origin !== api) return route.abort();
      const headers = { 'access-control-allow-origin': origin, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS,PATCH', 'content-range': '0-0/1' };
      const respond = (json, status = 200) => route.fulfill({ status, headers, json });
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      const table = url.pathname.split('/').at(-1);
      if (url.pathname === '/auth/v1/user') return respond(session.user);
      if (table === 'profiles') {
        if (request.method() === 'PATCH') return route.fulfill({ status: 204, headers });
        if (url.searchParams.has('id')) return respond(request.headers().accept?.includes('vnd.pgrst.object') ? profile : [profile]);
        if (calls.booking) await directory;
        return respond([profile]);
      }
      if (table === 'site_visits' && request.method() === 'POST') {
        const attempt = ++calls.booking;
        if (attempt === 1) await firstResponse;
        if (mode === 'lost') return route.abort('failed');
        if (mode === 'rejected' && attempt === 1) return respond({ code: '23514', message: 'fixture rejection' }, 400);
        return respond({ ...visit, ...request.postDataJSON(), id: visitId }, 201);
      }
      if (table === 'site_visits') return respond(detail ? [{ ...visit, attended: didAttend ?? null }] : []);
      if (table === 'send-sms') {
        calls.sms.push(request.postDataJSON());
        return respond({ ok: false });
      }
      if (table === 'set_site_visit_attendance') {
        ++calls.attendance;
        await firstResponse;
        didAttend = request.postDataJSON().p_attended;
        return respond(null);
      }
      if (table === 'app_config') return respond({ id: 1, company_phone: '' });
      if (table === 'has_permission') return respond(false);
      if (request.method() !== 'GET' && !['sms_log', 'download_log', 'activity_log'].includes(table)) {
        return respond({ message: 'Fictional fixture: write blocked' }, 405);
      }
      return respond([]);
    });
    const page = await context.newPage();
    try {
      const response = await page.goto(origin + path + (detail ? '/' + visitId : '/new'), { timeout: 120000 });
      assert.equal(response.status(), 200);
      await run(page, calls, responseRelease, directoryRelease);
    } catch (error) {
      console.error(await page.locator('body').innerText().catch(() => ''), calls);
      throw error;
    } finally {
      responseRelease();
      directoryRelease();
      await context.close();
    }
  }
  const press = async (page) => {
    await page.getByLabel('Full name').fill(visit.name);
    await page.getByLabel('Contact').fill(visit.contact);
    await page.getByRole('button', { name: 'Sun', exact: true }).click();
    const date = page.getByRole('button', { name: /^Exact date:/ });
    await date.click();
    const calendar = page.getByRole('group', { name: 'Choose an available visit date' });
    await expect(calendar).toBeVisible();
    await expect(calendar.getByRole('button', { name: /^Monday/ }).first()).toBeDisabled();
    await date.press('Escape');
    await expect(date).toBeFocused();
    await page.getByRole('button', { name: 'Submit request' }).click({ timeout: 30000 });
  };
  const heading = (page) => page.getByRole('heading', { name: 'Visit request saved' });
  try {
    await scenario({ mode: 'saved' }, async (page, calls, release, releaseDirectory) => {
      await press(page);
      await expect(page.getByRole('button', { name: 'Saving…' })).toBeDisabled();
      await expect(heading(page)).toHaveCount(0);
      assert.equal(calls.sms.length, 0);
      await page.locator('form').evaluate((form) => { form.requestSubmit(); form.requestSubmit(); });
      release();
      await expect(heading(page)).toBeVisible();
      await expect(heading(page)).toBeFocused();
      await expect(page.getByText('This request is awaiting confirmation.')).toBeVisible();
      await expect(page.getByText(/has been texted|Management has been notified/i)).toHaveCount(0);
      assert.equal(calls.booking, 1);
      // The manager directory is deliberately still held.
      await expect.poll(() => calls.sms.length).toBe(1);
      assert.match(calls.sms[0].message, /We'll confirm shortly/);
      assert.match(calls.sms[0].message, /Sunday 12:00/);
      releaseDirectory();
      const pdfEvent = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download request form (PDF)' }).click();
      const file = await pdfEvent;
      assert.match(file.suggestedFilename(), /\.pdf$/);
      assert.match((await fs.readFile(await file.path())).subarray(0, 8).toString(), /^%PDF-/);
      await expect(page.getByRole('status').filter({ hasText: 'sent to your browser' })).toBeVisible();
      await page.getByRole('button', { name: 'Log another' }).click();
      await expect(page.getByLabel('Full name')).toHaveValue('');
      await expect(page.getByLabel('Contact')).toHaveValue('');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    });
    await scenario({ mode: 'rejected', reducedMotion: true }, async (page, calls, release) => {
      await press(page);
      release();
      await expect(page.getByRole('alert').filter({ hasText: 'isn’t valid' }).or(page.getByRole('alert').filter({ hasText: "isn't valid" }))).toBeVisible();
      await expect(heading(page)).toHaveCount(0);
      await expect(page.getByLabel('Full name')).toHaveValue(visit.name);
      assert.equal(calls.sms.length, 0);
      await page.getByRole('button', { name: 'Submit request' }).click();
      await expect(heading(page)).toBeVisible();
      const svgShape = await page.locator('svg.lucide-check :is(path, polyline)').first().evaluate((shape) => getComputedStyle(shape).animationName);
      assert.equal(svgShape, 'none');
      assert.equal(calls.booking, 2);
    });
    await scenario({ mode: 'lost' }, async (page, calls, release) => {
      await press(page);
      release();
      await expect(page.getByRole('alert').filter({ hasText: 'could not verify whether' })).toBeVisible();
      await expect(heading(page)).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Submit request' })).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Check Site Visits' })).toHaveAttribute('href', path);
      assert.equal(calls.booking, 1);
      assert.equal(calls.sms.length, 0);
    });
    await scenario({ detail: true }, async (page, calls, release) => {
      await page.getByRole('radio', { name: 'Client attended', exact: true }).click({ timeout: 30000 });
      await page.getByRole('button', { name: 'Save attendance', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Saving attendance…' })).toBeDisabled();
      await expect(page.getByText('Attendance saved.', { exact: true })).toHaveCount(0);
      release();
      await expect(page.getByText('Attendance saved.', { exact: true })).toBeVisible();
      await expect(page.getByText('Attended', { exact: true }).first()).toBeVisible();
      assert.equal(calls.attendance, 1);
    });
    console.log('PASS: fictional pending booking, held notification lookup, double-submit, PDF, reset, rejection/retry, reduced motion, lost response, signed-in attendance.');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
