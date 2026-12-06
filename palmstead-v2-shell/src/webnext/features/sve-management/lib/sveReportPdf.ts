import { jsPDF } from 'jspdf';
import { sitePdfFields, sitePdfHeader, sitePdfSectionBar, SITE_MUTED, SITE_NAVY } from '../../site-visits/lib/sitePdfPrimitives';
import { pdfGeneratedStamp, pdfReportFooter } from '../../../shared/lib/pdfReport';
import { sanitizePdfText } from '../../../shared/lib/pdfText';
import { buildSveExecutiveReportPdf } from './sveExecutiveReportPdf';
import type { SveDayReport, SiteVisit, SveSubmissionRecord } from '../../../types/domain';

// The client-facing feedback export keeps the existing site document
// primitives. The consolidated internal day report has its own report
// layout with summary visuals, raw forms, manager review and cost ledger.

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
  chargeGroup?: { key: string; label: string };
  amount: number | null;
  linkedLead: boolean;
  attendance: SveReportAttendance;
};

export function buildSveDayReportPdf(report: SveDayReport, logoDataUri: string | null, generatedByName?: string | null, attendanceByVisitId: Record<string, SveReportAttendance> = {}, submissionsById: Record<string, SveSubmissionRecord> = {}, costAllocations: SveReportCostAllocation[] = []): jsPDF {
  return buildSveExecutiveReportPdf(report, logoDataUri, generatedByName, attendanceByVisitId, submissionsById, costAllocations);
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

