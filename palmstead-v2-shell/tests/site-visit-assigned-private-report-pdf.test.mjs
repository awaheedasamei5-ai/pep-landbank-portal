import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dutyReportFeedbackLine, makeAssignedDutyReportPdf } from '../src/webnext/features/site-visits/lib/assignedDutyReport.ts';

const archive = {
  state: 'archived', revision: 2, archiveId: '00000000-0000-4000-8000-000000000001', archivedAt: '2026-12-05T17:00:00Z',
  summary: 'The team completed the outing and checked that refreshments were available.',
  facts: { dutyId: '00000000-0000-4000-8000-000000000002', date: '2026-12-05', site: 'Fictional Palm Site', visitTime: '9:30 AM',
    booked: 5, attended: 4, didNotAttend: 1, unconfirmed: 0, feedbackReceived: 1, feedbackMissing: 3, rated: 1, averageRating: 4 },
};
test('only the immutable archived report can be exported to PDF', () => {
  assert.throws(() => makeAssignedDutyReportPdf({ ...archive, state: 'draft', archiveId: null }), /Archive the report/);
  const a = makeAssignedDutyReportPdf(archive).output('arraybuffer');
  const b = makeAssignedDutyReportPdf(archive).output('arraybuffer');
  assert.equal(Buffer.from(a).subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual(new Uint8Array(a), new Uint8Array(b));
});

test('download paginates closeout notes and reports missing feedback honestly', () => {
  const doc = makeAssignedDutyReportPdf({ ...archive, summary: 'Completed safely.\n'.repeat(130) });
  assert.ok(doc.getNumberOfPages() > 1);
  assert.match(dutyReportFeedbackLine({ ...archive.facts, averageRating: null, rated: 0 }), /No overall ratings/);
  assert.match(dutyReportFeedbackLine(archive.facts), /4.00 \/ 5 \(1 rated\)/);
});

test('archive must be confirmed and never calls publication, share, SMS or leave RPCs', () => {
  const screen = readFileSync(new URL('../src/webnext/features/site-visits/screens/AssignedDutyReportsScreen.tsx', import.meta.url), 'utf8');
  assert.match(screen, /Confirm archive/);
  assert.match(screen, /site_visit_archive_assigned_report/);
  assert.match(screen, /makeAssignedDutyReportPdf\(report\)/);
  assert.doesNotMatch(screen, /sendSms|site_visit_attest_comp_report|issueDayReportLink|publishDayReport|request_site_visit_comp_leave/);
});
