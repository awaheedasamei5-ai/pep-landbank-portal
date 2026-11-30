import { jsPDF } from 'jspdf';
import { sitePdfFields, sitePdfHeader, sitePdfSectionBar, svaGridRow, SITE_MUTED, SITE_NAVY } from '../../site-visits/lib/sitePdfPrimitives';
import { pdfGeneratedStamp, pdfReportFooter } from '../../../shared/lib/pdfReport';
import { sanitizePdfText } from '../../../shared/lib/pdfText';
import { reviewDigest } from './sveReviewDigest';
import type { SveDayReport, SiteVisit, SveSubmissionRecord } from '../../../types/domain';

// Full rebuild, real user asks (2026-09-05): (1) "the report isn't
// supposed to be for a single client after client but a full report
// after every site visit" -- this now takes one SveDayReport (every
// client visited that day), not one SiteVisit/SveSubmissionRecord pair;
// (2) "when u look at the report the system currently generates its
// lazily done ... look at how the text even looks stretched stupidly not
// alignment" -- the old version built on the generic navy/gold
// pdfReport.ts toolkit (a different visual family from the real v1-style
// site-visit documents); this instead reuses sitePdfPrimitives.ts, the
// same exact-ported v1 primitives already proven correct for the Site
// Visit Request/Authorization forms, so all three site-visit documents
// now read as one consistent, deliberately-designed family instead of a
// bespoke one-off layout.
function fmtLongDate(iso: string): string {
  if (!iso) return '';
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function ghanaTimestamp(value: string | null): string {
  if (!value) return 'Not sent';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Timestamp unavailable';
  return `${date.toLocaleString('en-GB', { timeZone: 'Africa/Accra', dateStyle: 'medium', timeStyle: 'short' })} GMT`;
}

export type SveReportAttendance = 'attended' | 'no-show' | 'unconfirmed' | 'cancelled';
export type SveReportCostAllocation = {
  visitId: string;
  clientName: string;
  agentName: string;
  amount: number;
  linkedLead: boolean;
};

function amount(value: number): string {
  return `GHS ${value.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function reportFields(doc: jsPDF, initialY: number, fields: [string, string | number | null | undefined][], nextPage: () => number): number {
  let y = initialY;
  const pageW = doc.internal.pageSize.getWidth();
  for (const [label, value] of fields) {
    const lines = doc.splitTextToSize(sanitizePdfText(String(value == null || value === '' ? '—' : value)), pageW - 24) as string[];
    if (y + 9 + Math.min(lines.length, 3) * 5 > 275) y = nextPage();
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...SITE_MUTED);
    doc.setFontSize(8.5);
    doc.text(sanitizePdfText(label.toUpperCase()), 12, y);
    y += 5;
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(20, 20, 20);
    doc.setFontSize(10.5);
    for (const line of lines) {
      if (y + 5 > 275) y = nextPage();
      doc.text(line, 12, y);
      y += 5;
    }
    y += 4;
  }
  return y;
}

export function buildSveDayReportPdf(report: SveDayReport, logoDataUri: string | null, generatedByName?: string | null, attendanceByVisitId: Record<string, SveReportAttendance> = {}, submissionsById: Record<string, SveSubmissionRecord> = {}, costAllocations: SveReportCostAllocation[] = []): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const nextPage = () => {
    doc.addPage();
    const top = sitePdfHeader(doc, 'EXPERIENCE REPORT · CONTINUED', logoDataUri);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...SITE_MUTED);
    doc.text(sanitizePdfText(`${report.site} · ${fmtLongDate(report.visitDate)}`), 12, top + 4);
    return top + 12;
  };
  let y = sitePdfHeader(doc, 'SITE VISIT EXPERIENCE REPORT', logoDataUri);
  y += 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...SITE_NAVY);
  doc.text(sanitizePdfText(`${report.site} - ${fmtLongDate(report.visitDate)}`), 12, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...SITE_MUTED);
  doc.text(sanitizePdfText(`${report.entries.length} scheduled client${report.entries.length === 1 ? '' : 's'} · prepared by ${report.preparedByName || '-'}`), 12, y + 6);
  y += 13;

  y = reportFields(doc, y, [
    ['Report record', report.id],
    ['Prepared', ghanaTimestamp(report.createdAt)],
    ['Sent to Management', ghanaTimestamp(report.sentAt)],
  ], nextPage);
  y += 3;

  const attendance = report.entries.map((entry) => attendanceByVisitId[entry.siteVisitId] ?? 'unconfirmed');
  const attendedCount = attendance.filter((value) => value === 'attended').length;
  const noShowCount = attendance.filter((value) => value === 'no-show').length;
  const unconfirmedCount = attendance.filter((value) => value === 'unconfirmed').length;
  const cancelledCount = attendance.filter((value) => value === 'cancelled').length;
  const submissions = report.entries.filter((entry) => !!entry.submissionId).length;
  y = sitePdfSectionBar(doc, y, pageW, 'VISIT OUTCOMES & EVIDENCE');
  y = reportFields(doc, y, [
    ['Attendance', `${attendedCount} attended · ${noShowCount} did not attend · ${unconfirmedCount} unconfirmed${cancelledCount ? ` · ${cancelledCount} cancelled` : ''}`],
    ['Client feedback surveys', `${submissions} submitted of ${report.entries.length} scheduled clients`],
  ], nextPage);
  y += 3;

  const budget = report.weeklyVisitForm;
  const approvedActual = budget?.status === 'Finalized' && !!budget.approvedBy;
  if (y > 205) y = nextPage();
  y = sitePdfSectionBar(doc, y, pageW, 'AUTHORIZATION & LOGISTICS COST');
  if (budget) {
    const items = [
      ['Vehicle rental', budget.vehicleRentalEst, budget.vehicleRentalAct],
      ["Driver's tip", budget.driversTipEst, budget.driversTipAct],
      ['Fuel', budget.fuelEst, budget.fuelAct],
      ['Refreshment', budget.refreshmentEst, budget.refreshmentAct],
      ['T&T', budget.tntEst, budget.tntAct],
    ] as const;
    const estimated = items.reduce((sum, item) => sum + item[1], 0);
    const actual = items.reduce((sum, item) => sum + item[2], 0);
    const columns = [64, 40, 40, 42];
    y += svaGridRow(doc, 12, y, columns, [{ text: 'Cost category', bold: true }, { text: 'Estimate', bold: true, align: 'right' }, { text: 'Actual', bold: true, align: 'right' }, { text: 'Variance', bold: true, align: 'right' }], 7);
    for (const [label, estimate, spent] of items) {
      y += svaGridRow(doc, 12, y, columns, [{ text: label }, { text: amount(estimate), align: 'right' }, { text: amount(spent), align: 'right' }, { text: amount(spent - estimate), align: 'right' }], 7);
    }
    y += svaGridRow(doc, 12, y, columns, [{ text: 'Total', bold: true }, { text: amount(estimated), bold: true, align: 'right' }, { text: amount(actual), bold: true, align: 'right' }, { text: amount(actual - estimated), bold: true, align: 'right' }], 7);
    y += 5;
    y = reportFields(doc, y, [
      ['Authorization record', `${budget.id} · ${budget.status}${budget.approvedByName ? ` · approved by ${budget.approvedByName}` : ''}`],
      ['Cost basis', approvedActual ? 'Approved actual. Variance is actual less estimate; a positive amount is over budget.' : 'Recorded actual is provisional until Management approval. No per-client cost is attributed yet.'],
      ['Approved cost per confirmed attendee', approvedActual && attendedCount > 0 ? amount(actual / attendedCount) : 'Not available until actuals are approved and attendance confirmed.'],
    ], nextPage);
  } else {
    y = reportFields(doc, y, [['Cost status', 'No linked Site Visit Authorization form. Cost and cost-per-client are unavailable.']], nextPage);
  }
  y += 3;

  const daySummary = report.siteSummaryAi || report.siteSummary;
  if (daySummary) {
    if (y > 245) y = nextPage();
    y = sitePdfSectionBar(doc, y, pageW, "SITE MANAGER'S SUMMARY OF THE DAY");
    y = reportFields(doc, y, [
      ['Site manager original notes', report.siteSummary],
      ...(report.siteSummaryAi ? [['AI-polished manager summary', report.siteSummaryAi] as [string, string]] : []),
    ], nextPage);
    y += 3;
  }

  const review = report.dayReview ?? {};
  if (Object.values(review).some((value) => !!value?.trim())) {
    if (y > 205) y = nextPage();
    y = sitePdfSectionBar(doc, y, pageW, "SITE MANAGER'S OPERATIONS REVIEW");
    y = reportFields(doc, y, [
      ['Departure and return', `${review.departureTime || 'Not recorded'} / ${review.returnTime || 'Not recorded'}`],
      ['Vehicle condition', review.vehicleCondition],
      ['Air conditioning', review.airConditioning],
      ['Site condition and readiness', review.siteReadiness],
      ['Operational challenges', review.operationalChallenges],
      ['Client complaints and themes', review.clientComplaints],
      ['Safety or security incidents', review.safetyIncidents],
      ['Actions taken', review.resolutions],
      ['Staff and service observations', review.teamObservations],
      ['Follow-up plan and owners', review.nextActions],
    ], nextPage);
    y += 3;
  }

  if (y > 200) y = nextPage();
  y = sitePdfSectionBar(doc, y, pageW, `CLIENT-BY-CLIENT FEEDBACK (${report.entries.length})`);
  if (report.entries.length === 0) {
    y = reportFields(doc, y, [['Clients', 'No site visits were logged for this day.']], nextPage);
  }
  report.entries.forEach((entry, i) => {
    let continued = false;
    if (y > 245) {
      y = sitePdfSectionBar(doc, nextPage(), pageW, 'CLIENT FEEDBACK · CONTINUED');
      continued = true;
    }
    if (i > 0 && !continued) {
      doc.setDrawColor(226, 231, 237);
      doc.setLineWidth(0.3);
      doc.line(12, y - 3, pageW - 12, y - 3);
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(...SITE_NAVY);
    doc.text(sanitizePdfText(entry.clientName || 'Client'), 12, y);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...SITE_MUTED);
    doc.text(sanitizePdfText(entry.clientContact || ''), pageW - 12, y, { align: 'right' });
    y += 6;

    const submission = entry.submissionId ? submissionsById[entry.submissionId] : null;
    const clientAnswers: [string, string | null][] = submission ? [
      ['Client survey submitted', ghanaTimestamp(submission.createdAt)],
      ['Client answer — full name', submission.fullName],
      ['Client answer — phone', submission.phone],
      ['Client answer — site visited', submission.siteVisited],
      ['Client answer — date of visit', submission.visitDate],
      ['Client answer — site manager or agent', submission.siteManagerName],
      ['Client answer — relationship rating', submission.relationshipRating == null ? null : `${submission.relationshipRating} / 5`],
      ['Client answer — overall rating', submission.overallRating == null ? null : `${submission.overallRating} / 5`],
      ['Client answer — NPS score', submission.npsScore == null ? null : String(submission.npsScore)],
      ['Client answer — journey to site', submission.journeyRating],
      ['Client answer — how site matched expectations', submission.siteDescriptionRating],
      ['Client answer — reason below expectation', submission.belowExpectationReason],
      ['Client answer — visit handling', submission.handlingFeedback],
      ['Client answer — purchase intent', submission.purchaseIntent],
      ['Client answer — improvement suggestions', submission.improvementSuggestions],
      ['Client answer — additional comments', submission.additionalComments],
    ] : [];
    const fields: [string, string | null][] = [
      ['Site visit record', entry.siteVisitId],
      ['Attendance', ({ attended: 'Attended', 'no-show': 'Did not attend', unconfirmed: 'Unconfirmed', cancelled: 'Cancelled' })[attendanceByVisitId[entry.siteVisitId] ?? 'unconfirmed']],
      ['Client survey', entry.submissionId ? `Submitted (${entry.submissionId})${submission ? '; original answers follow.' : '; original answers unavailable to this account.'}` : 'No client feedback survey submitted.'],
      ...clientAnswers,
      ['AI summary of client feedback — not verbatim', entry.aiFeedbackSummary],
      ["Site manager's original debrief", reviewDigest(entry.managerReview) || null],
      ['AI-polished manager debrief — not client testimony', entry.managerNotesAi],
    ];
    y = reportFields(
      doc,
      y,
      fields.filter(([, v]) => v),
      nextPage
    );
    y += 2;
  });

  y = nextPage();
  y = sitePdfSectionBar(doc, y, pageW, 'APPROVED COST BY STAFF AND CLIENT');
  if (!approvedActual) {
    y = reportFields(doc, y, [['Allocation status', 'No Management-approved actual is linked to this visit day. Client and staff costs are intentionally withheld.']], nextPage);
  } else if (costAllocations.length === 0) {
    y = reportFields(doc, y, [['Allocation status', 'No approved visit-level allocations are available to this account. Check attendance, authorization approval, and access to the allocation ledger.']], nextPage);
  } else {
    const byStaff = new Map<string, SveReportCostAllocation[]>();
    for (const allocation of costAllocations) {
      const rows = byStaff.get(allocation.agentName) ?? [];
      rows.push(allocation);
      byStaff.set(allocation.agentName, rows);
    }
    for (const [staffName, rows] of [...byStaff.entries()].sort(([a], [b]) => a.localeCompare(b))) {
      if (y > 240) y = nextPage();
      y = sitePdfSectionBar(doc, y, pageW, `${staffName} · ${rows.length} ATTENDED`);
      y = reportFields(doc, y, [['Staff share of approved actual', amount(rows.reduce((sum, row) => sum + row.amount, 0))]], nextPage);
      for (const row of rows.sort((a, b) => a.clientName.localeCompare(b.clientName))) {
        y = reportFields(doc, y, [[`${row.clientName}${row.linkedLead ? '' : ' (pipeline link missing)'}`, amount(row.amount)]], nextPage);
      }
    }
    const allocated = costAllocations.reduce((sum, row) => sum + row.amount, 0);
    const actual = (budget?.vehicleRentalAct ?? 0) + (budget?.driversTipAct ?? 0) + (budget?.fuelAct ?? 0) + (budget?.refreshmentAct ?? 0) + (budget?.tntAct ?? 0);
    if (y > 225) y = nextPage();
    y = sitePdfSectionBar(doc, y, pageW, 'FINANCIAL RECONCILIATION');
    y = reportFields(doc, y, [
      ['Approved day actual', amount(actual)],
      ['Sum allocated across attendees', amount(allocated)],
      ['Difference', amount(actual - allocated)],
      ['Status', Math.abs(actual - allocated) < 0.005 ? 'Reconciled to the pesewa.' : 'Not reconciled. Check missing visits or ledger access before relying on staff totals.'],
    ], nextPage);
  }

  pdfReportFooter(doc, 'Trulander JSF Limited');
  pdfGeneratedStamp(doc, generatedByName);
  return doc;
}

export function sveDayReportFilename(visitDate: string): string {
  return `SVE_Report_${visitDate}.pdf`;
}

// Real user ask (2026-10-31): "the customer experience, we are unable to
// download their feedbacks, it only shows on the screen." The Feedback
// tab's own expanded card already shows one client's real raw submission
// but had no export -- staff were told to build a whole day report just
// to get one client's answers on paper. This is deliberately a single
// raw-submission export (no AI summary, no manager debrief -- those only
// exist once a day report is built), reusing the exact same visual
// primitives as buildSveDayReportPdf so this reads as the same document
// family, not a bespoke one-off.
export function buildSveSubmissionPdf(siteVisit: SiteVisit, submission: SveSubmissionRecord, logoDataUri: string | null, generatedByName?: string | null): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  let y = sitePdfHeader(doc, 'CLIENT FEEDBACK', logoDataUri);
  y += 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...SITE_NAVY);
  doc.text(sanitizePdfText(siteVisit.name || submission.fullName), 12, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...SITE_MUTED);
  const metaBits = [siteVisit.site, siteVisit.plot, siteVisit.visitDate, submission.phone].filter(Boolean);
  doc.text(sanitizePdfText(metaBits.join(' · ')), 12, y + 6);
  y += 13;

  y = sitePdfFields(doc, y, [
    ['Feedback submitted', ghanaTimestamp(submission.createdAt)],
    ['Feedback record', submission.id],
    ['Site visit record', siteVisit.id],
  ]);
  y += 2;

  y = sitePdfSectionBar(doc, y, pageW, 'RATINGS');
  const ratingFields: [string, string | number | null][] = [
    ['Overall rating', submission.overallRating != null ? `${submission.overallRating} / 5` : null],
    ['Relationship/handling rating', submission.relationshipRating != null ? `${submission.relationshipRating} / 5` : null],
    ['Net promoter score (NPS)', submission.npsScore],
  ];
  y = sitePdfFields(
    doc,
    y,
    ratingFields.filter(([, v]) => v != null)
  );
  y += 2;

  y = sitePdfSectionBar(doc, y, pageW, 'CLIENT FEEDBACK');
  const feedbackFields: [string, string | null][] = [
    ['Journey to the site', submission.journeyRating],
    ['How the site matched expectations', submission.siteDescriptionRating],
    ['Why below expectation (if any)', submission.belowExpectationReason],
    ['On how their visit was handled', submission.handlingFeedback],
    ['Purchase intent', submission.purchaseIntent],
    ['Improvement suggestions', submission.improvementSuggestions],
    ['Additional comments', submission.additionalComments],
  ];
  const presentFeedback = feedbackFields.filter(([, v]) => v);
  y = sitePdfFields(doc, y, presentFeedback.length > 0 ? presentFeedback : [['Feedback', 'No additional feedback provided.']]);

  pdfReportFooter(doc, 'Trulander JSF Limited');
  pdfGeneratedStamp(doc, generatedByName);
  return doc;
}

export function sveSubmissionFilename(clientName: string, visitDate: string): string {
  const safeName = clientName.trim().replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '') || 'Client';
  return `SVE_Feedback_${safeName}_${visitDate}.pdf`;
}

