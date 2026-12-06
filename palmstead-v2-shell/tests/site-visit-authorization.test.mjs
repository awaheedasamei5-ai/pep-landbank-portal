import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { QueryClient } from '@tanstack/react-query';

// Next resolves the feature's extensionless TS imports during its build;
// use the same sources under Node without changing production imports.
const hook = registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND' && specifier.startsWith('.') && context.parentURL?.endsWith('.ts')) {
        return next(specifier + '.ts', context);
      }
      throw error;
    }
  },
});
const { authorizationCalendarDate, authorizationStageLabel, allowedDayIsos, shiftAuthorizationDate, weekEndIso } =
  await import('../src/webnext/features/site-visit-auth/lib/siteVisitAuthLogic.ts');
const { authorizationViewerScope, readAuthorizationVisits, readAuthorizationForms, readAuthorizationFormById, readCompleteAuthorizationRows } =
  await import('../src/webnext/features/site-visit-auth/lib/siteVisitAuthReadPlan.ts');
const { buildSiteVisitAuthPdf } =
  await import('../src/webnext/features/site-visit-auth/lib/siteVisitAuthPdf.ts');
hook.deregister();

test('Sunday review links find the right complete week and jumps respect Ghana dates even in positive/negative device zones', () => {
  const saved = process.env.TZ;
  try {
    for (const tz of ['Pacific/Auckland', 'UTC', 'America/Los_Angeles']) {
      process.env.TZ = tz;
      assert.deepEqual(authorizationCalendarDate('2026-12-06'), { day: '2026-12-06', weekStart: '2026-11-30' });
      assert.equal(weekEndIso('2026-11-30'), '2026-12-06');
      assert.equal(shiftAuthorizationDate('2026-11-30', 7), '2026-12-07');
      assert.equal(shiftAuthorizationDate('2026-11-30', -7), '2026-11-23');
      assert.equal(allowedDayIsos('2026-11-30').length, 7);
      assert.equal(allowedDayIsos('2026-11-30').at(-1), '2026-12-06');
      assert.equal(authorizationCalendarDate('2026-11-31'), null);
      assert.equal(authorizationCalendarDate('2026-13-01'), null);
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

test('records continue beyond the API cap and small server pages do not masquerade as complete', async () => {
  const rows = Array.from({ length: 552 }, (_, i) => ({ id: 'fictional-' + String(i).padStart(4, '0') }));
  const calls = [];
  const result = await readCompleteAuthorizationRows(async (from, to) => {
    calls.push([from, to]);
    return { data: rows.slice(from, Math.min(to + 1, from + 200)), count: rows.length, error: null };
  });
  assert.deepEqual(result, rows);
  assert.deepEqual(calls, [[0, 249], [200, 449], [400, 649]]);
  assert.deepEqual(await readCompleteAuthorizationRows(async () => ({ data: [], count: 0, error: null })), []);
});

test('a failed later page, changing count, missing count, partial page or repeat all fail closed', async () => {
  const row = { id: 'lab-a' };
  const next = { id: 'lab-b' };
  const fault = new Error('fixture read failed');
  const page = (data, count, error = null) => ({ data, count, error });
  await assert.rejects(readCompleteAuthorizationRows(async (from) => from ? page(null, null, fault) : page([row], 2)), (e) => e === fault);
  await assert.rejects(readCompleteAuthorizationRows(async (from) => from ? page([next], 3) : page([row], 2)), /records changed/i);
  await assert.rejects(readCompleteAuthorizationRows(async () => page([row], null)), /verified/i);
  await assert.rejects(readCompleteAuthorizationRows(async (from) => from ? page([], 2) : page([row], 2)), /only part/i);
  await assert.rejects(readCompleteAuthorizationRows(async () => page([row], 2)), /records changed/i);
});

test('week limits and stable ordering are sent to Supabase; review excludes private contact fields and evidence opens the exact form', async () => {
  const calls = [];
  const client = {
    from(table) {
      calls.push(['from', table]);
      const result = table === 'site_visits' ? { id: 'fictional-visit', visit_date: '2026-12-06' } :
        { id: 'fictional-form', week_start: '2026-11-30', visit_date: null };
      const query = Object.fromEntries(['select', 'order', 'is', 'range', 'gte', 'lte', 'eq'].map((method) =>
        [method, (...args) => { calls.push([method, ...args]); return query; }]));
      query.then = (resolve) => resolve({ data: [result], count: 1, error: null });
      query.maybeSingle = () => Promise.resolve({ data: result, error: null });
      return query;
    },
  };
  const [visit] = await readAuthorizationVisits(client, { start: '2026-11-30', end: '2026-12-06' });
  assert.equal(visit.visitDate, '2026-12-06');
  assert.deepEqual(calls.filter(([op]) => ['is', 'gte', 'lte', 'order'].includes(op)), [
    ['is', 'deleted_at', null], ['order', 'visit_date', { ascending: false }], ['order', 'id'],
    ['gte', 'visit_date', '2026-11-30'], ['lte', 'visit_date', '2026-12-06'],
  ]);
  calls.length = 0;
  await readAuthorizationVisits(client);
  assert.deepEqual(calls[1], ['select', 'id,visit_date', { count: 'exact' }]);
  calls.length = 0;
  await readAuthorizationForms(client, '2026-11-30');
  assert.deepEqual(calls.at(-1), ['eq', 'week_start', '2026-11-30']);
  calls.length = 0;
  assert.equal((await readAuthorizationFormById(client, 'fictional-form')).id, 'fictional-form');
  assert.deepEqual(calls.at(-1), ['eq', 'id', 'fictional-form']);
});

test('document and management caches isolate role and viewer when switching within the same browser', () => {
  const cache = new QueryClient();
  const key = (profile) => ['siteVisitCostReview', ...authorizationViewerScope(profile, false)];
  const manager = { key: 'fictional-a', role: 'manager' };
  cache.setQueryData(key(manager), { id: 'manager-only' });
  assert.equal(cache.getQueryData(key({ ...manager, role: 'staff' })), undefined);
  assert.equal(cache.getQueryData(key({ ...manager, key: 'fictional-b' })), undefined);
  assert.equal(cache.getQueryData(key(null)), undefined);
});

test('legacy finalized PDF does not claim confirmed spending; a real approved actual does', () => {
  const legacy = {
    id: 'fictional-auth', weekStart: '2026-11-30', visitDate: '2026-12-06', status: 'Finalized',
    estimateApprovedAt: null, actualSubmittedAt: null, approvedByName: 'Fictional Approver', finalizedAt: '2026-12-06T12:00:00Z',
  };
  assert.equal(authorizationStageLabel(legacy), 'Legacy actual unconfirmed');
  const actual = { ...legacy, actualSubmittedAt: '2026-12-06T11:00:00Z' };
  assert.equal(authorizationStageLabel(actual), 'Actual approved');
  const visits = Array.from({ length: 65 }, (_, index) => ({ name: `Client ${index + 1}`, people: 1, contact: '000' }));
  const pdf = buildSiteVisitAuthPdf(legacy, visits, null, null, 'Fictional Generator');
  const contents = pdf.output();
  assert.ok(pdf.getNumberOfPages() >= 2);
  assert.ok(contents.includes('legacy finalized record / spending unconfirmed'));
  assert.ok(!contents.includes('Fictional Approver'));
  assert.ok(contents.includes('Client 65'));
  assert.ok(contents.match(/Client Name/g).length >= 2);
  assert.equal(contents.match(/by Fictional Generator/g).length, pdf.getNumberOfPages());
  const approved = buildSiteVisitAuthPdf(actual, [], null, null, 'Fictional Generator').output();
  assert.ok(approved.includes('Actual approved: Fictional Approver'));
});
