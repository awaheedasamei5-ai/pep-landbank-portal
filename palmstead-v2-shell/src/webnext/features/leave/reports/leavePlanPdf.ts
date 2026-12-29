import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { LeaveHoliday } from '../../../types/domain';
import type { LeavePlanRow } from "../lib/readLeavePlanRows";
import { existingLeaveClosureDates } from '../lib/existingLeaveClosures';
import { exactLeaveCalendarDays, leavePlanningDay, scheduledLeaveSubmission } from '../lib/leavePlanningDates';

export type PlanScope = { kind: 'team' } | { kind: 'personal'; key: string; name: string };

const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ink: [number, number, number] = [19, 36, 55];
const accent: [number, number, number] = [0, 106, 95];
const muted: [number, number, number] = [73, 91, 108];
const statusLabels = { planned: 'Planned', pending: 'Awaiting approval', approved: 'Approved' } as const;
type PlanStatus = (typeof statusLabels)[keyof typeof statusLabels] | 'Dates need review' | 'Start date passed';

export function monthlyLeavePlan(requests: readonly LeavePlanRow[], closures: readonly LeaveHoliday[], year: number, scope: PlanScope, asOfDay = leavePlanningDay()) {
  const months = monthNames.map((name) => ({ name, rows: [] as { name: string; dates: string[]; status: PlanStatus }[] }));
  for (const request of requests) {
    if (scope.kind === 'personal' && request.agentKey !== scope.key) continue;
    if (request.isEmergency || !(request.status === 'planned' || request.status === 'pending' || request.status === 'approved')) continue;
    const held = existingLeaveClosureDates(request, closures).length > 0;
    if (scope.kind === 'team' && (request.status === 'planned' || held)) continue;
    const dates = exactLeaveCalendarDays(request.dates).filter((date) => date.startsWith(year + '-'));
    if (!dates.length) continue;
    const expired = scope.kind === 'personal' && request.status === 'planned' &&
      scheduledLeaveSubmission(request.dates, asOfDay)?.state === 'expired';
    const status = expired ? 'Start date passed' : held ? 'Dates need review' : statusLabels[request.status];
    for (const [index, month] of months.entries()) {
      const inMonth = dates.filter((date) => Number(date.slice(5, 7)) === index + 1);
      if (inMonth.length) month.rows.push({ name: request.agentName?.trim() || 'Name not recorded', dates: inMonth, status });
    }
  }
  for (const month of months) month.rows.sort((a, b) => a.dates[0].localeCompare(b.dates[0]) || a.name.localeCompare(b.name));
  return months;
}

export function createLeavePlanPdf(
  requests: readonly LeavePlanRow[],
  closures: readonly LeaveHoliday[],
  year: number,
  scope: PlanScope,
  fonts: { regular: string; bold: string },
  generatedAt = new Date(),
) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', compress: true });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const margin = 16;
  const bodyWidth = width - margin * 2;
  const title = scope.kind === 'team' ? 'Team annual leave plan' : 'My annual leave plan';
  const stamp = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Accra' }).format(generatedAt);
  doc.setProperties({ title: year + ' ' + title, creator: 'Palmstead', subject: 'Annual leave by month' });
  for (const [file, weight, data] of [['Palmstead-Regular.ttf', 'normal', fonts.regular], ['Palmstead-Bold.ttf', 'bold', fonts.bold]] as const) {
    doc.addFileToVFS(file, data);
    doc.addFont(file, 'Palmstead', weight);
  }

  const months = monthlyLeavePlan(requests, closures, year, scope, leavePlanningDay(generatedAt));
  const entries = months.reduce((n, month) => n + month.rows.length, 0);
  const monthsUsed = months.filter((month) => month.rows.length).length;
  let cursor = 58;
  const caption = scope.kind === 'team' ? 'Management copy | Internal' : 'Personal copy | Private';
  const header = () => {
    const first = doc.getCurrentPageInfo().pageNumber === 1;
    doc.setFillColor(...accent);
    doc.rect(margin, 14, 11, 1.2, 'F');
    doc.setFont('Palmstead', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...accent);
    doc.text('PALMSTEAD  /  STAFF LEAVE', margin, 21);
    doc.setFontSize(first ? 22 : 15);
    doc.setTextColor(...ink);
    doc.text(title, margin, first ? 33 : 30);
    doc.setFontSize(first ? 22 : 15);
    doc.text(String(year), width - margin, first ? 33 : 30, { align: 'right' });
    doc.setFont('Palmstead', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...muted);
    doc.text(caption, margin, first ? 40 : 36);
  };
  header();
  doc.setFontSize(8);
  doc.text(stamp + ' GMT', width - margin, 40, { align: 'right' });
  if (scope.kind === 'personal') {
    doc.setFont('Palmstead', 'bold');
    const lines = doc.splitTextToSize(scope.name || 'Staff member', bodyWidth) as string[];
    doc.text(lines.slice(0, 4), margin, 47);
    cursor += Math.min(4, lines.length) * 3.8;
  }
  doc.setFillColor(233, 246, 243);
  doc.roundedRect(margin, cursor - 9, bodyWidth, 12, 2, 2, 'F');
  doc.setFont('Palmstead', 'bold'); doc.setTextColor(...accent);
  doc.text(monthsUsed + '/12 months with entries', margin + 4, cursor - 1.6);
  doc.text(entries + ' monthly entries', width - margin - 4, cursor - 1.6, { align: 'right' });
  cursor += 10;
  doc.setFont('Palmstead', 'normal'); doc.setTextColor(...muted);
  const context = scope.kind === 'team'
    ? ['Pending and approved annual leave only. Only approved entries are confirmed.', 'Private plans, dates under review, emergency leave and Site Visit leave are not shown.']
    : ['Planned, pending and approved annual leave. Only approved entries are confirmed.', 'Drafts marked Start date passed need new dates before sending.', 'Emergency and Site Visit leave are not shown.'];
  doc.text(context, margin, cursor, { lineHeightFactor: 1.5 });
  cursor += scope.kind === 'personal' ? 17 : 13;

  for (const month of months) {
    if (cursor > height - (month.rows.length ? 42 : 27)) {
      doc.addPage();
      header();
      cursor = 49;
    }
    doc.setFont('Palmstead', 'bold'); doc.setFontSize(12); doc.setTextColor(...ink);
    doc.text(month.name, margin, cursor);
    doc.setFont('Palmstead', 'normal'); doc.setFontSize(8); doc.setTextColor(...muted);
    doc.text(month.rows.length + (month.rows.length === 1 ? ' entry' : ' entries'), width - margin, cursor, { align: 'right' });
    if (!month.rows.length) {
      doc.setFillColor(246, 248, 250);
      doc.roundedRect(margin, cursor + 2, bodyWidth, 7.6, 1.5, 1.5, 'F');
      doc.text('No leave scheduled for this month.', margin + 4, cursor + 7.2);
      cursor += 16;
      continue;
    }
    autoTable(doc, {
      startY: cursor + 3,
      head: [['Staff member', month.name + ' dates', 'Days', 'Status']],
      body: month.rows.map((row) => [row.name, row.dates.map((date) => date.slice(8)).join(', '), String(row.dates.length), row.status]),
      margin: { top: 44, bottom: 20, left: margin, right: margin },
      theme: 'striped',
      styles: { font: 'Palmstead', fontSize: 8, cellPadding: 2.6, textColor: ink, valign: 'middle', overflow: 'linebreak' },
      headStyles: { fillColor: ink, textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [246, 248, 250] },
      columnStyles: { 0: { cellWidth: 58 }, 1: { cellWidth: 65 }, 2: { cellWidth: 14, halign: 'right' }, 3: { cellWidth: 41 } },
      rowPageBreak: 'avoid',
      showHead: 'everyPage',
      willDrawPage: ({ pageNumber }) => { if (pageNumber > 1) header(); },
      didParseCell: ({ cell, section, column }) => {
        if (section !== 'body' || column.index !== 3) return;
        if (cell.raw === 'Approved') { cell.styles.textColor = [0, 106, 80]; cell.styles.fontStyle = 'bold'; }
        if (cell.raw === 'Dates need review' || cell.raw === 'Start date passed') { cell.styles.textColor = [155, 59, 24]; cell.styles.fontStyle = 'bold'; }
      },
    });
    const lastTable = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable;
    cursor = lastTable.finalY + 10;
  }
  for (let i = 1; i <= doc.getNumberOfPages(); i++) {
    doc.setPage(i);
    doc.setDrawColor(220, 228, 234);
    doc.line(margin, height - 16, width - margin, height - 16);
    doc.setFont('Palmstead', 'normal'); doc.setFontSize(8); doc.setTextColor(...muted);
    doc.text(caption, margin, height - 10.5);
    doc.text(i + ' / ' + doc.getNumberOfPages(), width - margin, height - 10.5, { align: 'right' });
  }
  return doc;
}
