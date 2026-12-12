import { jsPDF } from 'jspdf';
import { sanitizePdfText } from '../../../shared/lib/pdfText';
import { reviewDigest } from './sveReviewDigest';
import type { SveDayReport, SveSubmissionRecord } from '../../../types/domain';
import type { SveReportAttendance, SveReportCostAllocation } from './sveReportPdf';

const NAVY = [14, 32, 55] as const;
const GREEN = [24, 121, 83] as const;
const ORANGE = [226, 94, 53] as const;
const INK = [34, 49, 65] as const;
const MUTED = [101, 117, 133] as const;
const LINE = [219, 227, 232] as const;
const PALE = [245, 248, 249] as const;
const WHITE = [255, 255, 255] as const;

const PAGE_W = 210;
const LEFT = 15;
const WIDTH = PAGE_W - LEFT * 2;
const BOTTOM = 273;

function clean(value: unknown): string {
  return sanitizePdfText(String(value == null || value === '' ? 'Not recorded' : value));
}

function dateLabel(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function timeLabel(value: string | null): string {
  if (!value) return 'Not published';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Timestamp unavailable' : `${date.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Accra' })} GMT`;
}

function money(value: number): string {
  return `GHS ${value.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function outcomeLabel(value: SveReportAttendance): string {
  return ({ attended: 'Attended', 'no-show': 'Did not attend', unconfirmed: 'Unconfirmed', cancelled: 'Cancelled' })[value];
}

export function buildSveExecutiveReportPdf(
  report: SveDayReport,
  logoDataUri: string | null,
  generatedByName: string | null | undefined,
  attendanceByVisitId: Record<string, SveReportAttendance>,
  submissionsById: Record<string, SveSubmissionRecord>,
  roster: SveReportCostAllocation[],
): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const budget = report.weeklyVisitForm;
  const approved = budget?.status === 'Finalized' && !!budget.approvedBy && !!budget.actualSubmittedAt;
  const booked = report.entries.length;
  const outcomes = report.entries.map((entry) => attendanceByVisitId[entry.siteVisitId] ?? 'unconfirmed');
  const attended = outcomes.filter((outcome) => outcome === 'attended').length;
  const noShow = outcomes.filter((outcome) => outcome === 'no-show').length;
  const unconfirmed = outcomes.filter((outcome) => outcome === 'unconfirmed').length;
  const surveys = report.entries.filter((entry) => !!entry.submissionId).length;
  const actual = budget ? budget.vehicleRentalAct + budget.driversTipAct + budget.fuelAct + budget.refreshmentAct + budget.tntAct : 0;
  let y = 0;
  let runningSection = 'OVERVIEW';

  function header(section: string, cover = false) {
    runningSection = section;
    if (!cover) doc.addPage();
    const height = cover ? 54 : 30;
    doc.setFillColor(...NAVY);
    doc.rect(0, 0, PAGE_W, height, 'F');
    doc.setFillColor(...GREEN);
    doc.rect(0, height - 2, PAGE_W, 2, 'F');
    if (logoDataUri) {
      try {
        doc.setFillColor(...WHITE);
        doc.roundedRect(LEFT, 7, 19, 19, 2, 2, 'F');
        doc.addImage(logoDataUri, 'PNG', LEFT + 1.2, 8.2, 16.6, 16.6);
      } catch { /* The report still works if the optional image is unavailable. */ }
    }
    const titleX = logoDataUri ? 39 : LEFT;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(cover ? 13 : 10.5);
    doc.setTextColor(...WHITE);
    doc.text('TRULANDER JSF LIMITED', titleX, cover ? 17 : 14);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(210, 226, 225);
    doc.text('SITE VISITS  /  INTERNAL REPORT', titleX, cover ? 24 : 20);
    if (cover) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(18);
      doc.setTextColor(...WHITE);
      doc.text('SITE VISIT EXPERIENCE', LEFT, 41);
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(...WHITE);
      doc.text(clean(section.toUpperCase()), PAGE_W - LEFT, 14, { align: 'right' });
    }
    y = height + (cover ? 10 : 9);
  }

  function ensure(height: number, section = 'REPORT CONTINUED') {
    if (y + height > BOTTOM) header(section);
  }

  function section(title: string, number?: string) {
    ensure(17, title);
    if (number) {
      doc.setFillColor(...ORANGE);
      doc.roundedRect(LEFT, y - 1, 10, 8, 2, 2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      doc.setTextColor(...WHITE);
      doc.text(number, LEFT + 5, y + 4.3, { align: 'center' });
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...NAVY);
    doc.text(clean(title), LEFT + (number ? 15 : 0), y + 5);
    doc.setDrawColor(...LINE);
    doc.line(LEFT, y + 9, PAGE_W - LEFT, y + 9);
    y += 15;
  }

  function shortCard(x: number, top: number, width: number, label: string, value: string, color: readonly [number, number, number] = NAVY) {
    doc.setFillColor(...PALE);
    doc.setDrawColor(...LINE);
    doc.roundedRect(x, top, width, 28, 2, 2, 'FD');
    doc.setFillColor(...color);
    doc.rect(x, top, 1.6, 28, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.setTextColor(...color);
    doc.text(clean(value), x + 5, top + 15);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(clean(label), x + 5, top + 22);
  }

  function paragraph(label: string, value: unknown, tint = PALE, maxWidth = WIDTH) {
    const text = clean(value);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.3);
    const lines = doc.splitTextToSize(text, maxWidth - 11) as string[];
    let cursor = 0;
    do {
      if (y + 22 > BOTTOM) header(`${runningSection} / CONTINUED`);
      const capacity = Math.max(1, Math.floor((BOTTOM - y - 15) / 4.6));
      const part = lines.slice(cursor, cursor + capacity);
      const height = 13 + part.length * 4.6;
      doc.setFillColor(...tint);
      doc.roundedRect(LEFT, y, maxWidth, height, 2, 2, 'F');
      doc.setFillColor(...GREEN);
      doc.rect(LEFT, y, 1.3, height, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...MUTED);
      doc.text(clean(cursor ? `${label} / CONTINUED` : label).toUpperCase(), LEFT + 5, y + 6);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.3);
      doc.setTextColor(...INK);
      doc.text(part, LEFT + 5, y + 12, { lineHeightFactor: 1.27 });
      y += height + 3;
      cursor += part.length;
    } while (cursor < lines.length);
  }

  function pair(leftLabel: string, leftValue: unknown, rightLabel: string, rightValue: unknown) {
    const gap = 4;
    const width = (WIDTH - gap) / 2;
    doc.setFontSize(9);
    const leftLines = doc.splitTextToSize(clean(leftValue), width - 10) as string[];
    const rightLines = doc.splitTextToSize(clean(rightValue), width - 10) as string[];
    const height = 13 + Math.max(leftLines.length, rightLines.length) * 4.4;
    if (height > 85) {
      paragraph(leftLabel, leftValue);
      paragraph(rightLabel, rightValue);
      return;
    }
    ensure(height + 4, `${runningSection} / CONTINUED`);
    for (const [index, label, lines] of [[0, leftLabel, leftLines], [1, rightLabel, rightLines]] as const) {
      const x = LEFT + index * (width + gap);
      doc.setFillColor(...PALE);
      doc.roundedRect(x, y, width, height, 2, 2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(...MUTED);
      doc.text(clean(label).toUpperCase(), x + 4, y + 6);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...INK);
      doc.text(lines, x + 4, y + 12, { lineHeightFactor: 1.24 });
    }
    y += height + 4;
  }

  header('Overview', true);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(...NAVY);
  doc.text(clean(`${report.site}  /  ${dateLabel(report.visitDate)}`), LEFT, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  doc.text(clean(`Prepared by ${report.preparedByName || 'Not recorded'}  •  ${report.status === 'sent' ? 'Published' : 'Draft'}`), LEFT, y + 11);
  y += 19;

  const gap = 4;
  const cardW = (WIDTH - gap * 3) / 4;
  shortCard(LEFT, y, cardW, 'Booked', String(booked));
  shortCard(LEFT + (cardW + gap), y, cardW, 'Attended', String(attended), GREEN);
  shortCard(LEFT + 2 * (cardW + gap), y, cardW, 'Did not attend', String(noShow), ORANGE);
  shortCard(LEFT + 3 * (cardW + gap), y, cardW, 'Surveys received', String(surveys));
  y += 38;

  section('Attendance and evidence', '01');
  const barW = WIDTH;
  const totalForBar = Math.max(1, booked);
  const attendedW = barW * attended / totalForBar;
  const noShowW = barW * noShow / totalForBar;
  doc.setFillColor(...LINE);
  doc.roundedRect(LEFT, y, barW, 8, 2, 2, 'F');
  if (attendedW > 0) { doc.setFillColor(...GREEN); doc.rect(LEFT, y, attendedW, 8, 'F'); }
  if (noShowW > 0) { doc.setFillColor(...ORANGE); doc.rect(LEFT + attendedW, y, noShowW, 8, 'F'); }
  y += 15;
  doc.setFontSize(8.2);
  doc.setTextColor(...MUTED);
  doc.text(clean(`${attended} attended  •  ${noShow} did not attend  •  ${unconfirmed} unconfirmed  •  ${surveys} surveys received`), LEFT, y);
  y += 12;

  section('Approved spending', '02');
  if (budget) {
    const estimated = budget.vehicleRentalEst + budget.driversTipEst + budget.fuelEst + budget.refreshmentEst + budget.tntEst;
    const rows = [
      ['Vehicle', budget.vehicleRentalEst, budget.vehicleRentalAct],
      ['Driver', budget.driversTipEst, budget.driversTipAct],
      ['Fuel', budget.fuelEst, budget.fuelAct],
      ['Refreshments', budget.refreshmentEst, budget.refreshmentAct],
      ['Travel & transport', budget.tntEst, budget.tntAct],
    ] as const;
    const max = Math.max(1, ...rows.flatMap((row) => [row[1], row[2]]));
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text('CATEGORY', LEFT, y);
    doc.text('ESTIMATE', LEFT + 88, y, { align: 'right' });
    doc.text('RECORDED ACTUAL', PAGE_W - LEFT, y, { align: 'right' });
    y += 5;
    rows.forEach(([label, est, spent]) => {
      doc.setDrawColor(...LINE);
      doc.line(LEFT, y + 8.8, PAGE_W - LEFT, y + 8.8);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.6);
      doc.setTextColor(...INK);
      doc.text(label, LEFT, y + 4);
      doc.setFillColor(...LINE);
      doc.roundedRect(LEFT + 47, y + 1, 43, 3.5, 1.4, 1.4, 'F');
      doc.setFillColor(...GREEN);
      if (spent > 0) doc.roundedRect(LEFT + 47, y + 1, 43 * spent / max, 3.5, 1.4, 1.4, 'F');
      doc.text(money(est), LEFT + 119, y + 4, { align: 'right' });
      doc.text(money(spent), PAGE_W - LEFT, y + 4, { align: 'right' });
      y += 10;
    });
    y += 3;
    pair('Estimated total', money(estimated), approved ? 'Approved actual' : 'Recorded actual / provisional', money(actual));
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(clean(approved ? `Approved by ${budget.approvedByName || budget.approvedBy}.  Variance ${money(actual - estimated)}.` : 'Provisional actuals are excluded from cost attribution until Management approves.'), LEFT, y + 2);
    y += 5;
  } else {
    paragraph('Cost evidence', 'No Site Visit Authorization form is linked to this date. Estimates and actual costs are unavailable.');
  }

  header('Site manager review');
  section('Site manager account', '03');
  paragraph('Original account of the visit', report.siteSummary || 'Not recorded');
  if (report.siteSummaryAi) paragraph('Edited wording / not client testimony', report.siteSummaryAi);
  const review = report.dayReview ?? {};
  pair('Departure / return', `${review.departureTime || '—'} / ${review.returnTime || '—'}`, 'Vehicle / air conditioning', `${review.vehicleCondition || 'Not recorded'} / ${review.airConditioning || 'Not recorded'}`);
  paragraph('Site readiness and conditions', review.siteReadiness);
  paragraph('Operational challenges', review.operationalChallenges);
  paragraph('Client complaints and themes', review.clientComplaints);
  paragraph('Safety or security incidents', review.safetyIncidents);
  paragraph('Actions and resolutions', review.resolutions);
  paragraph('Staff and service observations', review.teamObservations);
  paragraph('Next actions and owners', review.nextActions);

  report.entries.forEach((entry, index) => {
    header(`Client ${index + 1} of ${report.entries.length}`);
    section(`Client feedback  /  ${index + 1} of ${report.entries.length}`, '04');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15);
    doc.setTextColor(...NAVY);
    doc.text(clean(entry.clientName), LEFT, y + 3);
    y += 9;
    pair('Attendance', outcomeLabel(attendanceByVisitId[entry.siteVisitId] ?? 'unconfirmed'), 'Contact', entry.clientContact);
    if (entry.bookedEstate !== undefined) paragraph('Booked estate', entry.bookedEstate ?? 'Not confirmed');
    const survey = entry.submissionId ? submissionsById[entry.submissionId] : null;
    if (!survey) {
      paragraph('Client form', entry.submissionId ? 'A submission is recorded, but the original answers are not available to this account.' : 'No client feedback form was submitted. No answers have been inferred.');
    } else {
      paragraph('Source and timestamp', `Original client form ${survey.id}  •  Submitted ${timeLabel(survey.createdAt)}. The answers below are recorded as supplied by the client.`);
      pair('Client name', survey.fullName, 'Phone number', survey.phone);
      pair('Site visited (client answer)', survey.siteVisited, 'Visit date', survey.visitDate);
      pair('Journey', survey.journeyRating, 'Site manager / agent named', survey.siteManagerName);
      pair('Relationship / handling', survey.relationshipRating == null ? 'Not recorded' : `${survey.relationshipRating} / 5`, 'Overall experience', survey.overallRating == null ? 'Not recorded' : `${survey.overallRating} / 5`);
      pair('Recommendation', survey.npsScore == null ? 'Not recorded' : `${survey.npsScore} / 10`, 'Purchase intent', survey.purchaseIntent);
      pair('Site matched expectations', survey.siteDescriptionRating, 'Reason if below expectations', survey.belowExpectationReason);
      paragraph('Client comments about staff handling', survey.handlingFeedback);
      paragraph('What the client would improve', survey.improvementSuggestions);
      paragraph('Additional client comments', survey.additionalComments);
    }
    if (attendanceByVisitId[entry.siteVisitId] === 'no-show') {
      section('Rescheduling follow-up');
      paragraph('Manager follow-up record', entry.noShowFollowUp || 'No follow-up note recorded yet.');
    } else {
      section('Site manager assessment');
      paragraph('Original manager debrief', reviewDigest(entry.managerReview) || 'Not recorded');
      if (entry.managerNotesAi) paragraph('Edited manager wording / not client testimony', entry.managerNotesAi);
      if (entry.aiFeedbackSummary) paragraph('AI summary / not the original response', entry.aiFeedbackSummary);
    }
  });

  header('Financial allocation');
  section('Cost ledger by client ownership', '05');
  paragraph('Allocation basis', approved
    ? 'Only the Management-approved daily actual is distributed to confirmed attendees. Company Lead costs are shown separately from staff client totals. Ownership not verified is never credited to a staff member.'
    : 'No submitted, approved actual is linked to this visit date. Costs remain unassigned, even if estimated or provisional actual amounts were entered.');
  const groups = new Map<string, { label: string; rows: SveReportCostAllocation[] }>();
  for (const row of roster) {
    const { key, label } = row.chargeGroup ?? { key: 'unknown', label: 'Ownership unverified' };
    const group = groups.get(key) ?? { label, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  if (groups.size === 0) paragraph('Visit roster', 'No accessible bookings were found for this day.');
  for (const { label, rows } of [...groups.values()].sort((a, b) => a.label.localeCompare(b.label))) {
    ensure(19, 'FINANCIAL ALLOCATION CONTINUED');
    const subtotal = rows.reduce((sum, row) => sum + (row.amount ?? 0), 0);
    doc.setFillColor(...NAVY);
    doc.roundedRect(LEFT, y, WIDTH, 10, 2, 2, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(...WHITE);
    doc.text(clean(label), LEFT + 4, y + 6.5);
    doc.text(approved ? money(subtotal) : 'Unassigned', PAGE_W - LEFT - 4, y + 6.5, { align: 'right' });
    y += 13;
    for (const row of rows.sort((a, b) => a.clientName.localeCompare(b.clientName))) {
      ensure(13, 'FINANCIAL ALLOCATION CONTINUED');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.6);
      doc.setTextColor(...INK);
      const client = doc.splitTextToSize(clean(row.clientName), 88) as string[];
      doc.text(client.slice(0, 2), LEFT + 4, y + 4);
      doc.setFontSize(7.4);
      doc.setTextColor(...MUTED);
      doc.text(outcomeLabel(row.attendance), LEFT + 100, y + 4);
      doc.text(row.linkedLead ? 'Pipeline linked' : 'Link missing', LEFT + 100, y + 8);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.6);
      doc.setTextColor(...NAVY);
      doc.text(row.amount == null ? '—' : money(row.amount), PAGE_W - LEFT - 4, y + 4, { align: 'right' });
      doc.setDrawColor(...LINE);
      doc.line(LEFT, y + 11, PAGE_W - LEFT, y + 11);
      y += 12;
    }
    y += 4;
  }
  const allocated = roster.reduce((sum, row) => sum + (row.amount ?? 0), 0);
  section('Reconciliation', '06');
  pair('Approved day actual', approved ? money(actual) : 'Not approved', 'Allocated to attendees', approved ? money(allocated) : 'Not allocated');
  paragraph('Difference and status', approved
    ? `${money(actual - allocated)}  /  ${Math.abs(actual - allocated) < 0.005 ? 'Balanced to the pesewa.' : 'Not balanced. Check missing bookings or ledger access before using client-group totals.'}`
    : 'Cost allocation awaits Management approval. This report does not treat provisional spending as an approved acquisition cost.');

  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor(...LINE);
    doc.line(LEFT, 282, PAGE_W - LEFT, 282);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(...MUTED);
    doc.text('TRULANDER JSF LIMITED  •  CONFIDENTIAL', LEFT, 287);
    doc.text(`${page} / ${pages}`, PAGE_W - LEFT, 287, { align: 'right' });
    doc.text(clean(`Generated ${timeLabel(new Date().toISOString())} by ${generatedByName || 'Staff'}`), LEFT, 292);
  }
  return doc;
}

