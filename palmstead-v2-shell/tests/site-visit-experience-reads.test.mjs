import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';

import { needsSveFeedbackRecords, readSveConversionVisits, sveConversionVisitsKey } from '../src/webnext/features/sve-management/lib/sveVisitReadPlan.ts';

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
          return {
            order: async (...args) => {
              calls.push(['order', ...args]);
              return { data: visits, error: null };
            },
          };
        },
      };
    },
  };
  assert.deepEqual(await readSveConversionVisits(fixture), visits);
  assert.deepEqual(calls, [
    ['from', 'site_visits'],
    ['select', '*'],
    ['order', 'visit_date', { ascending: false }],
  ]);
});

test('Performance distinguishes an empty result from a failed visit read', async () => {
  const fixture = (data, error) => ({ from: () => ({ select: () => ({ order: async () => ({ data, error }) }) }) });
  assert.deepEqual(await readSveConversionVisits(fixture(null, null)), []);
  const failure = new Error('fictional permission denial');
  await assert.rejects(readSveConversionVisits(fixture(null, failure)), (error) => error === failure);
});

test('conversion cache separates roles and still refreshes on the existing visit invalidation', async () => {
  const client = new QueryClient();
  const conversion = sveConversionVisitsKey('fictional', 'manager', false);
  const staffConversion = sveConversionVisitsKey('fictional', 'agent', false);
  const demoConversion = sveConversionVisitsKey('fictional', 'manager', true);
  const feedback = ['sveVisits'];
  client.setQueryData(conversion, [{ id: 'fictional-visit' }]);
  client.setQueryData(feedback, [{ siteVisit: { id: 'fictional-visit' }, invite: null, submission: null }]);
  assert.equal(client.getQueryData(staffConversion), undefined);
  assert.equal(client.getQueryData(demoConversion), undefined);
  assert.deepEqual(client.getQueryData(conversion), [{ id: 'fictional-visit' }]);
  await client.invalidateQueries({ queryKey: ['sveVisits'] });
  assert.equal(client.getQueryState(conversion)?.isInvalidated, true);
  assert.equal(client.getQueryState(feedback)?.isInvalidated, true);
});
