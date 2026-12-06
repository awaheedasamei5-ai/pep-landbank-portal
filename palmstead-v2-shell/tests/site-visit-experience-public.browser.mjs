// Run against a local app built with NEXT_PUBLIC_SUPABASE_URL=SV_FIXTURE_API.
// Network interception deliberately rejects every non-loopback request.
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';

const origin = new URL(process.env.SV_TEST_ORIGIN ?? 'http://127.0.0.1:21478');
const backend = new URL(process.env.SV_FIXTURE_API ?? 'http://127.0.0.1:21479');
assert.equal(origin.hostname, '127.0.0.1');
assert.equal(backend.hostname, '127.0.0.1');
const chromiumPath = process.env.SV_TEST_CHROMIUM;
const token = 'c1111111-1111-4111-8111-111111111111';
const secondToken = 'c1111111-1111-4111-8111-111111111112';

const browser = await chromium.launch({ executablePath: chromiumPath || undefined, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
try {
  for (const [label, viewport, result, reducedMotion] of [
    ['phone', { width: 320, height: 720 }, 'ok', 'no-preference'],
    ['desktop', { width: 1280, height: 900 }, 'already_submitted', 'reduce'],
    ['reduced motion phone', { width: 390, height: 844 }, 'ok', 'reduce'],
  ]) {
    const ctx = await browser.newContext({ viewport, reducedMotion, serviceWorkers: 'block' });
    let finishSubmission;
    const serverDecision = new Promise((resolve) => { finishSubmission = resolve; });
    try {
      let reads = 0;
      const writes = [];
      let used = result === 'already_submitted';
      let staleReadWouldFail = false;
      await ctx.route('**/*', async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === origin.origin) return route.continue();
        if (url.origin !== backend.origin) return route.abort();
        const headers = {
          'access-control-allow-origin': origin.origin, 'access-control-allow-headers': '*',
          'access-control-allow-methods': 'POST,OPTIONS',
        };
        if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
        const send = (json, status = 200) => route.fulfill({ json, status, headers });
        if (url.pathname === '/rest/v1/rpc/get_site_visit_invite') {
          reads += 1;
          if (reads === 1 || staleReadWouldFail) return send({ message: 'Isolated read failure' }, 503);
          if (req.postDataJSON().p_token !== token) return send([]);
          return send([{
            invite_id: 'fictional-invite', client_name: 'Fictional Reviewer', site: 'Fictional site',
            plot: 'Fixture plot only', visit_date: '2026-12-05',
            already_submitted: result === 'already_submitted' ? writes.length > 0 : used,
          }]);
        }
        if (url.pathname === '/rest/v1/rpc/submit_site_visit_experience') {
          writes.push(req.postDataJSON());
          staleReadWouldFail = true;
          used = true;
          await serverDecision;
          return send(result);
        }
        throw new Error(`Unexpected fixture request: ${req.method()} ${url.pathname}`);
      });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error));
      const opened = performance.now();
      const response = await page.goto(new URL(`/visit-feedback/${token}`, origin).href, { timeout: 120_000 });
      assert.equal(response.status(), 200);
      await expect(page.getByRole('alert').filter({ hasText: 'Please try loading the form again.' })).toBeVisible({ timeout: 15_000 });
      const loaded = Math.round(performance.now() - opened);
      const retry = performance.now();
      await page.getByRole('button', { name: 'Retry', exact: true }).click();
      const name = page.getByRole('textbox', { name: /Full Name/ });
      await expect(name).toBeVisible({ timeout: 12_000 });
      const retried = Math.round(performance.now() - retry);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      await page.getByRole('button', { name: 'Review my answers' }).click();
      await expect(page.getByRole('alert').filter({ hasText: 'Please fill in: your name.' })).toBeVisible();
      assert.equal(writes.length, 0);
      await name.fill('Fictional Reviewer');
      await page.getByRole('textbox', { name: /Phone Number/ }).fill('0200000000');
      await page.getByRole('button', { name: 'Good', exact: true }).click();
      await page.getByRole('radiogroup', { name: /relationship/ }).getByRole('radio', { name: '4 stars' }).click();
      await page.getByRole('radiogroup', { name: /Overall/ }).getByRole('radio', { name: '5 stars' }).click();
      await page.getByRole('radio', { name: '8', exact: true }).click();
      await page.getByRole('textbox', { name: /What could we improve/ }).fill('Fictional feedback');
      await page.getByRole('button', { name: 'Undecided' }).click();
      await page.getByRole('button', { name: 'Review my answers' }).click();
      await expect(page.getByRole('heading', { name: /Review your answers/ })).toBeFocused();
      await expect(page.getByText('Fictional feedback', { exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Edit my answers' }).click();
      await expect(name).toHaveValue('Fictional Reviewer');
      await page.getByRole('button', { name: 'Review my answers' }).click();
      await page.getByRole('button', { name: 'Confirm & submit' }).evaluate((button) => { button.click(); button.click(); });
      await expect(page.getByRole('button', { name: 'Submitting…' })).toBeDisabled();
      await expect(page.getByText('Your feedback has been received.', { exact: false })).toHaveCount(0);
      finishSubmission();
      if (result === 'ok') {
        await expect(page.getByRole('status')).toContainText('Your feedback has been received.');
        const animation = await page.getByRole('status').locator('svg').locator('..').evaluate((node) => getComputedStyle(node).animationName);
        assert.equal(animation === 'none', reducedMotion === 'reduce');
      } else {
        await expect(page.getByRole('status')).toContainText('already shared');
      }
      assert.equal(writes.length, 1);
      assert.deepEqual([writes[0].p_token, writes[0].p_full_name, writes[0].p_visit_date, writes[0].p_site_visited], [token, 'Fictional Reviewer', '2026-12-05', 'Fictional site']);
      assert.equal(reads, 2, 'A confirmed or already-used response must not depend on an extra lookup');
      assert.equal(await page.getByRole('button', { name: 'Confirm & submit' }).count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      staleReadWouldFail = false;
      await page.reload();
      await expect(page.getByRole('status')).toContainText('already shared');
      await page.goto(new URL(`/visit-feedback/${secondToken}`, origin).href);
      await expect(page.getByText("This link isn't valid")).toBeVisible();
      assert.equal(writes.length, 1);
      assert.deepEqual(errors, []);
      console.log(`PASS ${label}: single fictional submit, terminal ${result}, confirms motion preference, retry/read-only checks, new browser entry (first run includes dev compilation) ${loaded}ms, same-page Retry ${retried}ms`);
    } finally {
      finishSubmission();
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
