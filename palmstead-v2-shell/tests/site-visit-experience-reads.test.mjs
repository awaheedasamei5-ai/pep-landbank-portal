import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';

import { joinSveFeedbackRecords, needsSveFeedbackRecords, readAllSveRows, readSveConversionVisits, sveConversionVisitsKey, sveFeedbackVisitsKey } from '../src/webnext/features/sve-management/lib/sveVisitReadPlan.ts';

test('only the signed-in Feedback and authorized Day Reports views request feedback records', () => {
  for (const hasAccess of [false, true]) {
    for (const canViewReports of [false, true]) {
      assert.equal(needsSveFeedbackRecords('feedback', hasAccess, canViewReports), hasAccess);
      assert.equal(needsSveFeedbackRecords('reports', hasAccess, canViewReports), hasAccess && canViewReports);
      assert.equal(needsSveFeedbackRecords('conversion', hasAccess, canViewReports), false);
    }
  }
});

test('Performance reads only the original visit cohort, not invites or submissions', async () => {
  const visits = [
    { id: 'local-later', visit_date: '2026-12-07', agent_key: 'lab-a', deleted_at: null },
    { id: 'local-cancelled', visit_date: '2026-12-05', agent_key: 'lab-b', deleted_at: '2026-12-05T08:00:00Z' },
    { id: 'local-before-period', visit_date: '2026-09-02', agent_key: 'lab-c', deleted_at: null },
  ];
  const calls = [];
  const fixture = {
    from: (...args) => {
      calls.push(['from', ...args]);
      return {
        select: (...args) => {
          calls.push(['select', ...args]);
          const read = {
            order: (...args) => { calls.push(['order', ...args]); return read; },
            range: async (...args) => { calls.push(['range', ...args]); return { data: visits, error: null }; },
          };
          return read;
        },
      };
    },
  };
  assert.deepEqual(await readSveConversionVisits(fixture), visits);
  assert.deepEqual(calls, [
    ['from', 'site_visits'],
    ['select', '*'],
    ['order', 'visit_date', { ascending: false }],
    ['order', 'id'],
    ['range', 0, 499],
  ]);
});

test('Performance distinguishes an empty result from a failed visit read', async () => {
  const fixture = (data, error) => {
    const read = { order: () => read, range: async () => ({ data, error }) };
    return { from: () => ({ select: () => read }) };
  };
  assert.deepEqual(await readSveConversionVisits(fixture(null, null)), []);
  const failure = new Error('fictional permission denial');
  await assert.rejects(readSveConversionVisits(fixture(null, failure)), (error) => error === failure);
});

test('conversion cache separates roles and still refreshes on the existing visit invalidation', async () => {
  const client = new QueryClient();
  const conversion = sveConversionVisitsKey('fictional', 'manager', false);
  const staffConversion = sveConversionVisitsKey('fictional', 'agent', false);
  const demoConversion = sveConversionVisitsKey('fictional', 'manager', true);
  const feedback = sveFeedbackVisitsKey('fictional', 'manager', false);
  client.setQueryData(conversion, [{ id: 'fictional-visit' }]);
  client.setQueryData(feedback, [{ siteVisit: { id: 'fictional-visit' }, invite: null, submission: null }]);
  assert.equal(client.getQueryData(staffConversion), undefined);
  assert.equal(client.getQueryData(sveFeedbackVisitsKey('fictional', 'agent', false)), undefined);
  assert.equal(client.getQueryData(sveFeedbackVisitsKey('other-person', 'manager', false)), undefined);
  assert.equal(client.getQueryData(sveFeedbackVisitsKey('fictional', 'manager', true)), undefined);
  assert.equal(client.getQueryData(demoConversion), undefined);
  assert.deepEqual(client.getQueryData(conversion), [{ id: 'fictional-visit' }]);
  await client.invalidateQueries({ queryKey: ['sveVisits'] });
  assert.equal(client.getQueryState(conversion)?.isInvalidated, true);
  assert.equal(client.getQueryState(feedback)?.isInvalidated, true);
});


test('staff feedback and Performance do not stop at the API response limit', async () => {
  const rows = Array.from({ length: 1007 }, (_, id) => ({ id }));
  const calls = [];
  const read = async (from, to) => {
    calls.push([from, to]);
    return { data: rows.slice(from, to + 1), error: null };
  };
  assert.deepEqual(await readAllSveRows(read), rows);
  assert.deepEqual(calls, [[0, 499], [500, 999], [1000, 1499]]);
  const failure = new Error('second page unavailable');
  await assert.rejects(readAllSveRows((from, to) => from ? Promise.resolve({ data: null, error: failure }) : read(from, to)), (err) => err === failure);
});

test('Completed feedback is not hidden by an unanswered duplicate legacy invite', () => {
  const visits = [{ id: 'visit-a' }, { id: 'visit-b' }, { id: 'visit-c' }];
  const invites = [{ id: 'a-new', siteVisitId: 'visit-a' }, { id: 'a-old', siteVisitId: 'visit-a' }, { id: 'b', siteVisitId: 'visit-b' }];
  const submissions = [{ inviteId: 'a-old', value: 5 }, { inviteId: 'inaccessible', value: 2 }];
  assert.deepEqual(joinSveFeedbackRecords(visits, invites, submissions), [
    { siteVisit: visits[0], invite: invites[1], submission: submissions[0] },
    { siteVisit: visits[1], invite: invites[2], submission: null },
    { siteVisit: visits[2], invite: null, submission: null },
  ]);
});
