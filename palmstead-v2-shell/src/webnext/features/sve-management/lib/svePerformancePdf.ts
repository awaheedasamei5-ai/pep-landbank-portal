import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { SalespersonConversionStats } from '../hooks/useSveManagement';
import { sitePdfHeader, SITE_NAVY } from '../../site-visits/lib/sitePdfPrimitives';
import { pdfGeneratedStamp, pdfReportFooter } from '../../../shared/lib/pdfReport';
import { sanitizePdfText } from '../../../shared/lib/pdfText';

const clean = (value: string) => sanitizePdfText(value);
const money = (value: number | null) => value === null ? 'Not recorded' : `GHS ${value.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const rate = (part: number, total: number) => total ? `${Math.round(part / total * 100)}%` : '—';

export function buildSvePerformancePdf(
  rows: SalespersonConversionStats[], period: string, previous: SalespersonConversionStats[] | null,
  logo: string | null, generatedBy: string | null | undefined,
) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const pageW = doc.internal.pageSize.getWidth();
  let y = sitePdfHeader(doc, 'SITE VISIT PERFORMANCE', logo);
  doc.setTextColor(65, 77, 92);
  doc.setFontSize(10);
  doc.text(clean(`Visit dates: ${period}`), 14, y);
  y += 7;
  doc.setFontSize(8);
  doc.text('Scheduled visits and confirmed outcomes. Approved costs exclude visits without a finalized allocation.', 14, y);
  y += 10;
  const total = (key: 'visitorsBrought' | 'attended' | 'noShow' | 'converted') => rows.reduce((sum, row) => sum + row[key], 0);
  const booked = total('visitorsBrought');
  const attended = total('attended');
  const withCost = rows.reduce((sum, row) => sum + row.costedVisits, 0);
  const approvedCost = rows.reduce((sum, row) => sum + (row.attributedCost ?? 0), 0);
  autoTable(doc, {
    startY: y, margin: { left: 14, right: 14 }, theme: 'plain',
    body: [[
      `BOOKED\n${booked}`, `ATTENDED\n${attended}`, `NO SHOW\n${total('noShow')}`,
      `VISIT COST\n${withCost ? money(approvedCost) : 'Not recorded'}`,
    ]], styles: { fillColor: [245, 248, 249], textColor: [14, 32, 55], fontStyle: 'bold', fontSize: 10, cellPadding: 5 },
  });
  y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 9;
  if (previous) {
    const priorBooked = previous.reduce((sum, row) => sum + row.visitorsBrought, 0);
    const priorAttended = previous.reduce((sum, row) => sum + row.attended, 0);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...SITE_NAVY);
    doc.text('PREVIOUS EQUAL-LENGTH PERIOD', 14, y); y += 4;
    autoTable(doc, { startY: y, margin: { left: 14, right: 14 }, head: [['Measure', 'Selected', 'Previous', 'Change']],
      body: [
        ['Bookings', booked, priorBooked, booked - priorBooked],
        ['Attended', attended, priorAttended, attended - priorAttended],
        ['Attendance rate', rate(attended, booked), rate(priorAttended, priorBooked), 'percentage shown'],
      ], styles: { fontSize: 8, cellPadding: 2.8 }, headStyles: { fillColor: SITE_NAVY } });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 9;
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...SITE_NAVY);
  doc.text('STAFF COMPARISON', 14, y); y += 4;
  autoTable(doc, { startY: y, margin: { left: 14, right: 14, bottom: 20 }, head: [['Staff', 'Booked', 'Attended', 'No show', 'Full paid', 'Visit cost']],
    body: rows.map((row) => [clean(row.agentName), row.visitorsBrought, row.attended, row.noShow, row.converted, row.costedVisits ? money(row.attributedCost) : 'Not recorded']),
    styles: { fontSize: 7.3, cellPadding: 2.5, overflow: 'linebreak' }, headStyles: { fillColor: SITE_NAVY }, alternateRowStyles: { fillColor: [245, 248, 249] } });
  for (const row of rows) {
    doc.addPage();
    y = sitePdfHeader(doc, 'STAFF / CLIENT DETAIL', logo);
    doc.setFontSize(15); doc.setFont('helvetica', 'bold'); doc.setTextColor(...SITE_NAVY);
    doc.text(clean(row.agentName), 14, y); y += 8;
    doc.setFontSize(8.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(65, 77, 92);
    doc.text(`${row.visitorsBrought} booked  ·  ${row.attended} attended  ·  ${row.noShow} no show  ·  ${row.unconfirmed} unconfirmed`, 14, y); y += 5;
    doc.text(`${row.matchedLeads} accessible linked leads  ·  ${row.converted} fully paid  ·  ${money(row.paidValue)} cumulative linked payments`, 14, y); y += 5;
    doc.text(`Approved visit cost: ${row.costedVisits ? money(row.attributedCost) : 'Not recorded'}  ·  Costed attendees: ${row.costedVisits} of ${row.attended}`, 14, y); y += 8;
    if (!row.clients.length) {
      doc.setFontSize(10); doc.text('No bookings in this period.', 14, y);
      continue;
    }
    autoTable(doc, { startY: y, margin: { left: 14, right: 14, bottom: 20 }, head: [['Date / client', 'Site / outcome', 'Lead', 'Deal / paid', 'Visit cost']],
      body: row.clients.map((client) => [
        `${client.visitDate}\n${clean(client.name)}`, `${clean(client.site)}\n${client.outcome}`,
        client.leadLinked ? 'Linked' : 'Unlinked',
        client.amountPaid === null ? 'Unavailable' : `${money(client.dealValue)}\nPaid ${money(client.amountPaid)}`,
        money(client.approvedVisitCost),
      ]), styles: { fontSize: 7.2, cellPadding: 2.8, overflow: 'linebreak' }, headStyles: { fillColor: SITE_NAVY }, alternateRowStyles: { fillColor: [245, 248, 249] } });
  }
  pdfReportFooter(doc, 'Trulander JSF Limited');
  pdfGeneratedStamp(doc, generatedBy);
  return doc;
}
