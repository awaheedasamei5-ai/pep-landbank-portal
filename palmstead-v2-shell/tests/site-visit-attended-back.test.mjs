import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pipelineVisitBackContext, pipelineVisitDetailHref, pipelineVisitsHref } from '../src/webnext/shared/lib/pipelineVisitsLink.ts';

const range = {from:'2026-12-29',to:'2027-01-04'};
const prefix = 'fromPipeline=attended&from=2026-12-29&to=2027-01-04';
const params = (tail='') => new URLSearchParams(prefix+tail);

test('date and permitted per-staff scope round-trip through detail to the attended list', () => {
  const detail = pipelineVisitDetailHref('visit-1',range,'fixture-a');
  assert.equal(detail,'/dashboard/site-visits/visit-1?'+prefix+'&agent=fixture-a');
  const context = pipelineVisitBackContext(new URL(detail,'https://app.invalid').searchParams,'manager');
  assert.deepEqual(context,{range,staffKey:'fixture-a'});
  assert.equal(pipelineVisitsHref(context.range,context.staffKey), '/dashboard/site-visits?'+prefix+'&agent=fixture-a');
  assert.equal(pipelineVisitDetailHref('visit 1/piece'),'/dashboard/site-visits/visit%201%2Fpiece');
});

test('staff cannot keep Management staff scope, and only structured filters are carried', () => {
  assert.deepEqual(pipelineVisitBackContext(params('&agent=fixture-a'),'agent'),{range});
  assert.deepEqual(pipelineVisitBackContext(params('&returnTo=https%3A%2F%2Fexample.invalid'),'manager'),{range});
  assert.deepEqual(pipelineVisitBackContext(params(),'manager'),{range});
  assert.equal(pipelineVisitBackContext(params('&agent=https%3A%2F%2Fexample.invalid'),'manager'),null);
});

test('missing, unrecognized, impossible, or reversed dates keep the existing full-register fallback', () => {
  for (const query of ['', 'view=upcoming-week', 'fromPipeline=attended&from=2026-12-29',
    'fromPipeline=attended&from=2026-02-30&to=2027-01-04',
    'fromPipeline=attended&from=2027-02-01&to=2027-01-04',
    'fromPipeline=all&from=2026-12-29&to=2027-01-04']) {
    assert.equal(pipelineVisitBackContext(new URLSearchParams(query),'manager'),null);
  }
});
