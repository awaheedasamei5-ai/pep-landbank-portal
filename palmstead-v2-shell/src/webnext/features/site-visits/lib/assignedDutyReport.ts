import { jsPDF } from 'jspdf';

export type AssignedDutyFacts = {
  dutyId: string;
  date: string;
  site: string;
  visitTime: string;
  booked: number;
  attended: number;
  didNotAttend: number;
  unconfirmed: number;
  feedbackReceived: number;
  feedbackMissing: number;
  rated: number;
  averageRating: number | null;
};

export type AssignedDutyReport =
  | { state: 'draft'; revision: number; summary: string; facts: AssignedDutyFacts; archiveId: null; archivedAt: null }
  | { state: 'archived'; revision: number; summary: string; facts: AssignedDutyFacts; archiveId: string; archivedAt: string };

export function dutyReportFeedbackLine(facts: AssignedDutyFacts): string {
  return facts.averageRating === null
    ? 'No overall ratings were submitted.'
    : `Average overall rating: ${facts.averageRating.toFixed(2)} / 5 (${facts.rated} rated).`;
}

export function makeAssignedDutyReportPdf(report: AssignedDutyReport) {
  if (report.state !== 'archived' || !report.archiveId || !report.archivedAt) {
    throw new Error('Archive the report before downloading it.');
  }
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  pdf.setCreationDate(new Date(report.archivedAt));
  pdf.setFileId(report.archiveId.replaceAll('-', ''));
  pdf.setProperties({ title: 'Palmstead - Site Visit closeout', subject: 'Private staff report', author: 'Palmstead' });
  const { facts } = report;
  let y = 25;
  function line(text: string, size = 11, weight: 'normal' | 'bold' = 'normal') {
    pdf.setFont('helvetica', weight);
    pdf.setFontSize(size);
    pdf.setTextColor(18, 46, 44);
    const paragraphs: string[] = pdf.splitTextToSize(text, 172);
    for (const part of paragraphs) {
      if (y > 270) {
        pdf.addPage();
        y = 25;
      }
      pdf.text(part, 19, y);
      y += size * 0.44 + 1.2;
    }
  }
  line('PALMSTEAD   /   SITE VISITS', 11, 'bold');
  line('Outing closeout report', 25, 'bold');
  line(`${facts.site} | ${facts.date} | ${facts.visitTime} (Ghana)`);
  line('Private staff archive. The original reported figures are preserved.');
  y += 6;
  line('Attendance and feedback', 14, 'bold');
  line(`Bookings: ${facts.booked}   Attended: ${facts.attended}   Did not attend: ${facts.didNotAttend}`);
  line(`Attendees with feedback: ${facts.feedbackReceived}   Without feedback: ${facts.feedbackMissing}`);
  line(dutyReportFeedbackLine(facts));
  y += 6;
  line('Site manager closeout', 14, 'bold');
  line(report.summary);
  y += 5;
  line(`Archive reference: ${report.archiveId}`, 9);
  line(`Archived: ${new Date(report.archivedAt).toISOString()}`, 9);
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page += 1) {
    pdf.setPage(page);
    pdf.setFontSize(9);
    pdf.setTextColor(80, 95, 90);
    pdf.text(`PRIVATE  |  ${page} / ${pages}`, 19, 286);
  }
  return pdf;
}
