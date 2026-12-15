/* Run the app with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:21569 and
 * NEXT_PUBLIC_SUPABASE_ANON_KEY=fictional-only (no .env/live config).
 * Start Next on 127.0.0.1:21568. Run this file with node and a Playwright
 * Chromium install, or set BOOKING_CHROMIUM to a Chromium executable.
 * All test data, writes and SMS are intercepted; no backend is contacted.
 */
const { chromium, expect } = require('@playwright/test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');

const origin = new URL(process.env.BOOKING_ORIGIN ?? 'http://127.0.0.1:21568').origin;
const api = new URL(process.env.BOOKING_API ?? 'http://127.0.0.1:21569').origin;
assert.equal(new URL(origin).hostname, '127.0.0.1');
assert.equal(new URL(api).hostname, '127.0.0.1');
assert.notEqual(origin, api);
const path = '/dashboard/site-visits';
const uid = 'b0000000-0000-4000-8000-000000000001';
const companyLeadId = 'b0000000-0000-4000-8000-000000000003';
const visitId = 'b0000000-0000-4000-8000-000000000002';
const expires = Math.floor(Date.now() / 1000) + 3600;
const jwt = ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ exp: expires, sub: uid, role: 'authenticated' })).toString('base64url'), 'local-only'].join('.');
const profile = { id: uid, agent_key: 'lab-a', name: 'Fictional Staff', role: 'agent', active: true, email: 'lab-a@example.test' };
const session = { access_token: jwt, refresh_token: 'fixture-only', token_type: 'bearer', expires_in: 3600, expires_at: expires, user: { id: uid, role: 'authenticated', email: profile.email, app_metadata: {}, user_metadata: {}, aud: 'authenticated', created_at: '2026-01-01' } };
const tomorrowDate = new Date(Date.now() + 86400000);
const tomorrow = tomorrowDate.toISOString().slice(0, 10);
const tomorrowWeekday = new Intl.DateTimeFormat('en', {weekday: 'long', timeZone: 'Africa/Accra'}).format(tomorrowDate);
const visit = { id: visitId, agent_key: profile.agent_key, agent_name: profile.name, name: 'Fictional Client', contact: '0000000000', site: 'Fictional site', visit_date: '2026-01-03', status: 'Pending', created_at: '2026-01-02T08:00:00Z' };

(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.BOOKING_CHROMIUM || undefined,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking'],
  });
  async function scenario({ mode, detail = false, register = false, fromShortcut = false, nextSlots = false, width = 390, reducedMotion = false, query = '', companyView = false, existingCompany = false }, run) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, timezoneId: "Africa/Accra", reducedMotion: reducedMotion ? 'reduce' : 'no-preference', serviceWorkers: 'block' });
    const calls = { booking: 0, sms: [], attendance: 0, payloads: [], companyCreates: [], exactLeadReads: 0 };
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
      const headers = { 'access-control-allow-origin': origin, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,OPTIONS,PATCH', 'access-control-expose-headers': 'content-range', 'content-range': '0-0/1' };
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
        const payload = request.postDataJSON();
        calls.payloads.push(payload);
        const attempt = ++calls.booking;
        if (attempt === 1) await firstResponse;
        if (mode === 'lost') return route.abort('failed');
        if (mode === 'rejected' && attempt === 1) return respond({ code: '23514', message: 'fixture rejection' }, 400);
        return respond({ ...visit, ...payload, id: visitId, ...(mode === 'wrong-pool' ? { client_pool: 'personal' } : {}) }, 201);
      }
      if (table === 'site_visits' && nextSlots) return route.fulfill({ status: 200, headers: {...headers, 'content-range':'0-1/2'}, json: [
        {...visit, visit_date: tomorrow, visit_time: tomorrowWeekday + ' 9:00am', site: 'Nova Royal Enclave', name: 'Fictional Early Visit'},
        {...visit, id: 'b0000000-0000-4000-8000-000000000004', visit_date: tomorrow, visit_time: '10:00:00', site: 'Nova Royale Enclave', name: 'Fictional Later Visit'},
      ] });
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
      if (table === 'has_permission') return respond(companyView && request.postDataJSON()?.p_key === 'company_leads.view');
      if (table === 'leads' && url.searchParams.get('id') === `eq.${companyLeadId}`) {
        calls.exactLeadReads++;
        return respond(companyView ? [{ id: companyLeadId, agent_key: 'company', name: visit.name, contact: visit.contact }] : []);
      }
      if (table === 'leads' && url.searchParams.get('agent_key') === 'eq.company' && existingCompany) {
        return respond([{ id: companyLeadId, agent_key: 'company', name: visit.name, contact: visit.contact, date_added: '2026-01-02', plot_type: 'Full Plot', stage: 'New' }]);
      }
      if (table === 'create_site_visit_with_lead') calls.companyCreates.push(request.postDataJSON());
      if (request.method() !== 'GET' && !['sms_log', 'download_log', 'activity_log'].includes(table)) {
        return respond({ message: 'Fictional fixture: write blocked' }, 405);
      }
      return respond([]);
    });
    const page = await context.newPage();
    try {
      const response = await page.goto(origin + path + (detail ? '/' + visitId : nextSlots ? '?view=upcoming-week' : register || fromShortcut ? '' : '/new' + query), { timeout: 120000 });
      assert.equal(response.status(), 200);
      if (fromShortcut) {
        const shortcut = page.getByRole('link', { name: 'Log visit', exact: true });
        await expect(shortcut).toBeVisible();
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        await shortcut.tap();
        await expect(page).toHaveURL(origin + path + '/new');
      }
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
  const chooseDestination = (page) => page.getByRole('combobox', { name: 'Visit destination' }).selectOption({label:'Royal Palm Enclave, Tsopoli'});
  const press = async (page, checkDestination = false) => {
    await expect(page.getByLabel('Full name')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Submit request' })).toBeDisabled();
    await page.getByRole('radio', { name: /Not assigned/ }).check();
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
    if (checkDestination) {
      await page.getByRole('button', { name: 'Submit request' }).tap();
      await expect(page.getByRole('alert').filter({hasText: 'Choose a visit destination.'})).toBeVisible();
    }
    await chooseDestination(page);
    await page.getByRole('button', { name: 'Submit request' }).click({ timeout: 30000 });
  };
  const heading = (page) => page.getByRole('heading', { name: 'Visit request saved' });
  try {
    await scenario({ nextSlots: true, width: 320 }, async (page, calls) => {
      const next = page.getByRole('region', {name:'Next visit'});
      await expect(next.getByText('Fictional Early Visit')).toBeVisible({timeout:30000});
      await expect(next.getByText(/09:00 Ghana time · Nova Royale Enclave/)).toBeVisible();
      await expect(next.getByRole('link', {name:'Open visit'})).toHaveAttribute('href', path + '/' + visitId);
      await page.getByText('More filters', {exact: true}).tap();
      const sites = page.getByRole('combobox', {name:'Filter site'});
      await expect(sites.getByRole('option', {name:'Nova Royale Enclave', exact:true})).toHaveCount(1);
      await sites.selectOption({label:'Nova Royale Enclave'});
      await expect(page.getByText('Fictional Later Visit', {exact:true})).toBeVisible();
      assert.equal(calls.booking, 0);
    });
    await scenario({ mode: 'saved', fromShortcut: true, width: 320 }, async (page, calls, release, releaseDirectory) => {
      await press(page, true);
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
      assert.equal(calls.payloads[0].site, 'Royal Palm Enclave, Tsopoli');
      assert.equal(calls.payloads[0].client_pool, 'unlinked');
      assert.equal(calls.payloads[0].lead_id, null);
      assert.match(calls.sms[0].message, /We'll confirm your booking shortly/);
      assert.match(calls.sms[0].message, /Visit slot: .* at 12:00 Ghana time/);
      releaseDirectory();
      const pdfEvent = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download request form (PDF)' }).click();
      const file = await pdfEvent;
      assert.match(file.suggestedFilename(), /\.pdf$/);
      assert.match((await fs.readFile(await file.path())).subarray(0, 8).toString(), /^%PDF-/);
      await expect(page.getByRole('status').filter({ hasText: 'sent to your browser' })).toBeVisible();
      await page.getByRole('button', { name: 'Log another' }).click();
      await expect(page.getByLabel('Full name')).toHaveCount(0);
      await page.getByRole('radio', { name: /Personal client/ }).check();
      await expect(page.getByLabel('Full name')).toHaveValue('');
      await expect(page.getByLabel('Contact')).toHaveValue('');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    });
    await scenario({ mode: 'rejected', reducedMotion: true }, async (page, calls, release) => {
      await press(page);
      release();
      await expect(page.getByRole('alert').filter({ hasText: 'isn’t valid' }).or(page.getByRole('alert').filter({ hasText: "isn't valid" }))).toBeVisible();
      await expect(heading(page)).toHaveCount(0);
      await expect(page.getByLabel('Full name')).toHaveValue(visit.name);
      assert.equal(calls.sms.length, 0);
      await chooseDestination(page);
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
    await scenario({ mode: 'saved', companyView: true, query: `?leadId=${companyLeadId}&name=Ignored&contact=Ignored` }, async (page, calls, release) => {
      await expect(page.getByLabel('Full name')).toHaveValue(visit.name);
      await expect(page.getByLabel('Contact')).toHaveValue(visit.contact);
      await expect(page.getByText('Linked to an existing Company Leads record.', { exact: false })).toBeVisible();
      assert.equal(calls.exactLeadReads, 1);
      await page.getByRole('combobox', { name: 'Visit destination' }).selectOption({ label: 'Nova Royale Enclave' });
      await page.getByRole('button', { name: 'Submit request' }).click();
      release();
      await expect(heading(page)).toBeVisible();
      assert.equal(calls.payloads[0].client_pool, 'company');
      assert.equal(calls.payloads[0].agent_key, profile.agent_key);
      assert.equal(calls.payloads[0].lead_id, companyLeadId);
      assert.equal(calls.payloads[0].site, 'Nova Royal Enclave');
      await expect(page.getByText(/Fictional Client · .* · Nova Royale Enclave/)).toBeVisible();
      const pdf = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download request form (PDF)' }).click();
      const file = await pdf;
      if (process.env.BOOKING_PDFTOTEXT) {
        const rendered = require('node:child_process').execFileSync(process.env.BOOKING_PDFTOTEXT, [await file.path(), '-'], { encoding: 'utf8' });
        assert.match(rendered, /Nova Royale Enclave/i);
        assert.doesNotMatch(rendered, /Nova Royal Enclave/i);
      }
      await expect(page.getByRole('link', { name: 'Done' })).toHaveAttribute('href', `/dashboard/company-leads/${companyLeadId}`);
    });
    await scenario({ mode: 'saved', query: `?leadId=${companyLeadId}` }, async (page, calls) => {
      await expect(page.getByRole('alert').filter({ hasText: 'pipeline record is not available' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Submit request' })).toBeDisabled();
      assert.equal(calls.booking, 0);
    });
    await scenario({ register: true, companyView: true }, async (page) => {
      const shortcut = page.getByRole('link', { name: 'Book for a Company Lead' });
      await expect(shortcut).toHaveAttribute('href', path + '/new?pool=company');
      await shortcut.click();
      await expect(page.getByRole('radio', { name: /Company client/ })).toBeChecked();
      await expect(page.getByLabel('Full name')).toBeVisible();
    });
    await scenario({ query: '?pool=company' }, async (page, calls) => {
      await expect(page.getByRole('alert').filter({ hasText: 'This shortcut requires Company Leads access' })).toBeVisible();
      await expect(page.getByRole('radio', { name: /Company client/ })).toBeDisabled();
      await expect(page.getByLabel('Full name')).toHaveCount(0);
      await page.getByRole('radio', { name: /Personal client/ }).check();
      await expect(page.getByLabel('Full name')).toBeVisible();
      assert.equal(calls.booking, 0);
    });
    await scenario({ mode: 'saved', companyView: true, existingCompany: true }, async (page, calls, release) => {
      await page.getByRole('radio', { name: /Personal client/ }).check();
      await page.getByLabel('Full name').fill(visit.name);
      await page.getByLabel('Contact').fill(visit.contact);
      await expect(page.getByText(/match an existing record in a different client source/)).toBeVisible();
      await expect(page.getByRole('button', { name: 'Submit request' })).toBeDisabled();
      assert.equal(calls.booking, 0);
      await page.getByRole('radio', { name: /Company client/ }).check();
      await page.getByRole('combobox', { name: /Choose the pipeline record/ }).selectOption(companyLeadId);
      await chooseDestination(page);
      await page.getByRole('button', { name: 'Submit request' }).click();
      release();
      await expect(heading(page)).toBeVisible();
      assert.equal(calls.payloads[0].client_pool, 'company');
      assert.equal(calls.payloads[0].lead_id, companyLeadId);
    });
    for (const mode of ['saved', 'wrong-pool']) {
      await scenario({ mode, companyView: true, query: mode === 'wrong-pool' ? '?pool=company' : '' }, async (page, calls, release) => {
        const companyOption = page.getByRole('radio', { name: /Company client/ });
        if (mode === 'saved') {
          await expect(page.getByLabel('Full name')).toHaveCount(0);
          await companyOption.check();
        }
        await expect(companyOption).toBeChecked();
        await page.getByLabel('Full name').fill(visit.name);
        await page.getByLabel('Contact').fill('0000000001');
        await expect(companyOption).toBeChecked();
        await page.getByLabel('Contact').fill(visit.contact);
        await expect(page.getByRole('checkbox', { name: /Add Fictional to Company Leads/ })).toHaveCount(0);
        await chooseDestination(page);
      await page.getByRole('button', { name: 'Submit request' }).click();
        release();
        if (mode === 'saved') {
          await expect(heading(page)).toBeVisible();
          await expect(page.getByText('Filed under Company Leads.', { exact: false })).toBeVisible();
        } else {
          await expect(page.getByRole('alert').filter({ hasText: 'could not verify whether' })).toBeVisible();
          await expect(heading(page)).toHaveCount(0);
          assert.equal(calls.sms.length, 0);
        }
        assert.equal(calls.payloads[0].client_pool, 'company');
        assert.equal(calls.payloads[0].agent_key, profile.agent_key);
        assert.equal(calls.payloads[0].lead_id, null);
        assert.deepEqual(calls.companyCreates, []);
      });
    }
    await scenario({ detail: true }, async (page, calls, release) => {
      await page.getByRole('radio', { name: 'Client attended', exact: true }).click({ timeout: 30000 });
      await page.getByRole('button', { name: 'Save attendance', exact: true }).click();
      await expect(page.getByRole('button', { name: 'Saving attendance…' })).toBeDisabled();
      await expect(page.getByText('Attendance saved.', { exact: true })).toHaveCount(0);
      release();
      await expect(page.getByText('Attendance saved.', { exact: true })).toBeVisible();
      await expect(page.getByText('Attended', { exact: true }).first()).toBeVisible();
      assert.equal(calls.attendance, 1);
      await expect(page.getByRole('link', { name: 'Open authorization for this date' })).toHaveAttribute('href', '/dashboard/site-visit-authorization?date=2026-01-03');
    });
    console.log('PASS: earliest mobile booking slot, fictional pending booking, held notification lookup, double-submit, PDF, reset, rejection/retry, reduced motion, lost response, Company owner readback, view-only Company booking, unavailable exact lead, signed-in attendance and exact-date Authorization link.');
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
