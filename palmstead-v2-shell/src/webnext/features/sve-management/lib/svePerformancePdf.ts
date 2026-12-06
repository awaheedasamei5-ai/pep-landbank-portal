import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { SalespersonConversionStats } from '../hooks/useSveManagement';
import { sitePdfHeader, SITE_NAVY } from '../../site-visits/lib/sitePdfPrimitives';
import { pdfGeneratedStamp, pdfReportFooter } from '../../../shared/lib/pdfReport';
import { sanitizePdfText } from '../../../shared/lib/pdfText';
import { visitCostStatusLabel } from './visitCostStatus';

const clean = (value: string) => sanitizePdfText(value);
const money = (value: number | null) => value === null ? 'Not recorded' : `GHS ${value.toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const rate = (part: number, total: number) => total ? `${Math.round(part / total * 100)}%` : '—';

export function buildSvePerformancePdf(
  rows: SalespersonConversionStats[], period: string, previous: SalespersonConversionStats[] | null,
  logo: string | null, generatedBy: string | null | undefined, previousLabel?: string, scope = 'Client groups',
) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const pageW = doc.internal.pageSize.getWidth();
  let y = sitePdfHeader(doc, 'SITE VISIT PERFORMANCE', logo);
  doc.setTextColor(65, 77, 92);
  doc.setFontSize(10);
  doc.text(clean(`Visit dates: ${period} · ${scope}`), 14, y);
  y += 7;
  doc.setFontSize(8);
  doc.text('Visits and spending are grouped by client ownership, not the person who logged the booking.', 14, y);
  y += 10;
  const total = (key: 'visitorsBrought' | 'attended' | 'noShow' | 'converted') => rows.reduce((sum, row) => sum + row[key], 0);
  const booked = total('visitorsBrought');
  const attended = total('attended');
  const withCost = rows.reduce((sum, row) => sum + row.costedVisits, 0);
  const approvedZero = rows.reduce((sum, row) => sum + row.approvedZeroCost, 0);
  const awaiting = rows.reduce((sum, row) => sum + row.awaitingCostApproval, 0);
  const allocationMissing = rows.reduce((sum, row) => sum + row.allocationMissing, 0);
  const approvedCost = rows.reduce((sum, row) => sum + (row.attributedCost ?? 0), 0);
  autoTable(doc, {
    startY: y, margin: { left: 14, right: 14 }, theme: 'plain',
    body: [[
      `BOOKED\n${booked}`, `ATTENDED\n${attended}`, `NO SHOW\n${total('noShow')}`,
      `VISIT COST\n${withCost + approvedZero ? money(approvedCost) : 'Not approved'}`,
    ]], styles: { fillColor: [245, 248, 249], textColor: [14, 32, 55], fontStyle: 'bold', fontSize: 10, cellPadding: 5 },
  });
  y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 9;
  autoTable(doc, {
    startY: y, margin: { left: 14, right: 14 }, theme: 'plain',
    body: [[`AWAITING COST APPROVAL\n${awaiting}`, `APPROVED AT ZERO COST\n${approvedZero}`, `ALLOCATION EXCEPTIONS\n${allocationMissing}`]],
    styles: { fillColor: [247, 249, 250], textColor: [14, 32, 55], fontSize: 8, cellPadding: 3.5 },
  });
  y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 9;
  if (previous) {
    const priorBooked = previous.reduce((sum, row) => sum + row.visitorsBrought, 0);
    const priorAttended = previous.reduce((sum, row) => sum + row.attended, 0);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...SITE_NAVY);
    doc.text(clean(`PREVIOUS EQUAL-LENGTH PERIOD${previousLabel ? ` · ${previousLabel}` : ''}`), 14, y); y += 4;
    const priorAwaiting = previous.reduce((sum, row) => sum + row.awaitingCostApproval, 0);
    autoTable(doc, { startY: y, margin: { left: 14, right: 14 }, head: [['Measure', 'Selected', 'Previous', 'Change']],
      body: [
        ['Bookings', booked, priorBooked, booked - priorBooked],
        ['Attended', attended, priorAttended, attended - priorAttended],
        ['Awaiting cost approval', awaiting, priorAwaiting, awaiting - priorAwaiting],
        ['Attendance rate', rate(attended, booked), rate(priorAttended, priorBooked), 'percentage shown'],
      ], styles: { fontSize: 8, cellPadding: 2.8 }, headStyles: { fillColor: SITE_NAVY } });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 9;
  }
  doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...SITE_NAVY);
  doc.text('PERFORMANCE BY CLIENT GROUP', 14, y); y += 4;
  autoTable(doc, { startY: y, margin: { left: 14, right: 14, bottom: 20 }, head: [['Client group', 'Booked', 'Attended', 'No show', 'Awaiting cost', 'Visit cost']],
    body: rows.map((row) => [clean(row.agentName), row.visitorsBrought, row.attended, row.noShow, row.awaitingCostApproval, row.costedVisits + row.approvedZeroCost ? money(row.attributedCost) : 'Not approved']),
    styles: { fontSize: 7.3, cellPadding: 2.5, overflow: 'linebreak' }, headStyles: { fillColor: SITE_NAVY }, alternateRowStyles: { fillColor: [245, 248, 249] } });
  y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
  const leaders = rows.length > 1 ? rows.slice(0, 10) : [];
  if (leaders.length) {
    if (y + leaders.length * 6 + 12 > 278) { doc.addPage(); y = sitePdfHeader(doc, 'BOOKING COMPARISON', logo); }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(...SITE_NAVY);
    doc.text('BOOKINGS BY CLIENT GROUP', 14, y); y += 6;
    const max = Math.max(1, ...leaders.map((row) => row.visitorsBrought));
    for (const row of leaders) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(65, 77, 92);
      doc.text(clean(row.agentName).slice(0, 32), 14, y);
      doc.setFillColor(232, 237, 240); doc.roundedRect(82, y - 3.4, 94, 3.8, 1.5, 1.5, 'F');
      if (row.visitorsBrought) { doc.setFillColor(24, 121, 83); doc.roundedRect(82, y - 3.4, 94 * row.visitorsBrought / max, 3.8, 1.5, 1.5, 'F'); }
      doc.text(String(row.visitorsBrought), 183, y);
      y += 6;
    }
  }
  for (const row of rows) {
    doc.addPage();
    y = sitePdfHeader(doc, 'CLIENT GROUP DETAIL', logo);
    doc.setFontSize(15); doc.setFont('helvetica', 'bold'); doc.setTextColor(...SITE_NAVY);
    doc.text(clean(row.agentName), 14, y); y += 8;
    doc.setFontSize(8.5); doc.setFont('helvetica', 'normal'); doc.setTextColor(65, 77, 92);
    doc.text(`${row.visitorsBrought} booked  ·  ${row.attended} attended  ·  ${row.noShow} no show  ·  ${row.unconfirmed} unconfirmed`, 14, y); y += 5;
    doc.text(row.pool === 'personal' || row.pool === 'company'
      ? `${row.matchedLeads} verified linked leads  ·  ${row.converted} fully paid  ·  ${money(row.paidValue)} cumulative linked payments`
      : 'No sales credited while lead ownership is unverified or unlinked.', 14, y); y += 5;
    doc.text(`Approved visit cost: ${row.costedVisits + row.approvedZeroCost ? money(row.attributedCost) : 'Not approved'}  ·  Approved attendees: ${row.costedVisits + row.approvedZeroCost} of ${row.attended}`, 14, y); y += 5;
    doc.text(`Cost review: ${row.awaitingCostApproval} awaiting approval; ${row.approvedZeroCost} approved at zero; ${row.allocationMissing} allocation exceptions.`, 14, y); y += 8;
    if (!row.clients.length) {
      doc.setFontSize(10); doc.text('No bookings in this period.', 14, y);
      continue;
    }
    autoTable(doc, { startY: y, margin: { left: 14, right: 14, bottom: 20 }, head: [['Visit / client', 'Site / outcome', 'Lead', 'Deal / payments', 'Visit cost']],
      body: row.clients.map((client) => [
        `${client.visitDate}\n${clean(client.name)}\n${clean(client.contact)}`,
        `${clean(client.site)}${client.plot ? ` / ${clean(client.plot)}` : ''}\n${client.outcome}`,
        client.leadLinked ? client.leadDate ? `Linked ${client.leadDate}\nStage ${client.leadStage ?? '—'}` : 'Linked; inaccessible' : 'Unlinked',
        client.amountPaid === null ? 'Unavailable' : `${money(client.dealValue)}\nPaid ${money(client.amountPaid)}\nBalance ${money(Math.max(0, (client.dealValue ?? 0) - client.amountPaid))}`,
        `${client.costStatus === 'not-applicable' ? 'Not applicable' : client.costStatus === 'awaiting-approval' ? 'Not approved' : client.costStatus === 'allocation-missing' ? 'Needs allocation' : money(client.approvedVisitCost)}\n${visitCostStatusLabel[client.costStatus]}`,
      ]), styles: { fontSize: 7.2, cellPadding: 2.8, overflow: 'linebreak' }, headStyles: { fillColor: SITE_NAVY }, alternateRowStyles: { fillColor: [245, 248, 249] } });
  }
  pdfReportFooter(doc, 'Trulander JSF Limited');
  pdfGeneratedStamp(doc, generatedBy);
  return doc;
}
