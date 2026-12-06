"use client";

import { jsPDF } from 'jspdf';
import { sitePdfHeader, svaGridRow, SITE_INK } from '../../site-visits/lib/sitePdfPrimitives';
import { pdfStampSignature } from '../../../shared/lib/pdfSignature';
import { pdfGeneratedStamp } from '../../../shared/lib/pdfReport';
import { accompaniedText, COST_ROWS, costTotal, fmtLongDate, weekRangeLabel } from './siteVisitAuthLogic';
import type { SiteVisit, WeeklyVisitForm } from '../../../types/domain';

// Exact port of index.html's buildWeeklyVisitAuthPDF() (index.html:15563-
// 15629) -- the user supplied v1's own real generated PDF as ground
// truth. This is a real spreadsheet-style bordered grid table (svaGridRow,
// one rect() per cell), not the card-based layout an earlier pass here
// used -- same column widths, same reserved blank rows for handwritten
// entries, same "-" for a zero cost cell, same preparer/approver
// signature block below the table.
const COL_W = [30, 20, 18, 24, 30, 24, 22, 18]; // Client Name, Contact, Accompanied, Purpose, Pick-up, Transport, Feedback, Staff
const VISIT_COLS: { label: string; key: keyof SiteVisit | 'accompanied' }[] = [
  { label: 'Client Name', key: 'name' },
  { label: 'Contact', key: 'contact' },
  { label: 'Accompanied', key: 'accompanied' },
  { label: 'Purpose of visit', key: 'purpose' },
  { label: 'Pick-up Location', key: 'pickup' },
  { label: 'Transport Medium', key: 'transport' },
  { label: 'Feedback/Remarks', key: 'feedbackAfter' },
  { label: 'Staff', key: 'agentName' },
];

function svaMoney(n: number): string {
  return n ? n.toFixed(2) : '-';
}

export function buildSiteVisitAuthPdf(form: WeeklyVisitForm, visits: SiteVisit[], preparerSignature: string | null, logoDataUri: string | null, generatedByName?: string | null): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = sitePdfHeader(doc, 'SITE VISIT AUTHORIZATION', logoDataUri);
  y += 6;

  const x0 = 12;
  const tableW = COL_W.reduce((a, b) => a + b, 0);
  let tableTop = y;
  const actualApproved = form.status === 'Finalized' && !!form.actualSubmittedAt;
  const bottom = 279;
  const bookingHeading = () => svaGridRow(doc, x0, y, COL_W, VISIT_COLS.map((c) => ({ text: c.label, bold: true })));
  const costHeading = () => svaGridRow(doc, x0, y, COL_W, [{ text: '' }, { text: 'ESTIMATED COST', bold: true }, { text: '', span: 3 }, { text: 'ACTUAL EXPENSES', bold: true }, { text: '', span: 2 }]);
  function closeTable() {
    doc.setDrawColor(...SITE_INK);
    doc.setLineWidth(0.7);
    doc.rect(x0, tableTop, tableW, y - tableTop);
  }
  function continueTable(heading: () => number) {
    closeTable();
    doc.addPage();
    y = sitePdfHeader(doc, 'SITE VISIT AUTHORIZATION · CONTINUED', logoDataUri) + 6;
    tableTop = y;
    y += heading();
  }

  y += svaGridRow(doc, x0, y, COL_W, [{ text: 'AUTHORIZATION FORM-TSOPOLI SITE VISIT', span: 8, bold: true, align: 'center', size: 10.5 }], 8.5);
  y += svaGridRow(doc, x0, y, COL_W, [{ text: 'Site manager in charge' }, { text: form.siteManagerName || '', span: 7 }]);
  y += svaGridRow(doc, x0, y, COL_W, [
    { text: 'Date of visit' },
    { text: fmtLongDate(form.visitDate) || weekRangeLabel(form.weekStart).replace(/–/g, '-'), span: 3 },
    { text: '' },
    { text: 'Approved by:' },
    { text: actualApproved ? form.approvedByName || '' : '', span: 2 },
  ]);
  y += bookingHeading();
  visits.forEach((v) => {
    if (y + 6.2 > bottom) continueTable(bookingHeading);
    y += svaGridRow(
      doc,
      x0,
      y,
      COL_W,
      VISIT_COLS.map((c) => ({ text: c.key === 'accompanied' ? accompaniedText(v.people, v.accompanied) : (v[c.key as keyof SiteVisit] as string) || '' }))
    );
  });
  const blankRows = Math.max(3, 8 - visits.length);
  for (let i = 0; i < blankRows; i++) {
    if (y + 6.2 > bottom) continueTable(bookingHeading);
    y += svaGridRow(
      doc,
      x0,
      y,
      COL_W,
      VISIT_COLS.map(() => ({ text: '' }))
    );
  }

  // Keep the five costs, headings and total together on the same page.
  if (y + 6.2 * (COST_ROWS.length + 2) > bottom) continueTable(costHeading);
  else y += costHeading();
  COST_ROWS.forEach((r) => {
    y += svaGridRow(doc, x0, y, COL_W, [
      { text: r.estLabel },
      { text: svaMoney(Number(form[r.estKey] ?? 0)), align: 'right' },
      { text: '', span: 3 },
      { text: r.actLabel },
      { text: form.actualSubmittedAt || Number(form[r.actKey] ?? 0) ? svaMoney(Number(form[r.actKey] ?? 0)) : '', align: 'right' },
      { text: '' },
    ]);
  });
  y += svaGridRow(doc, x0, y, COL_W, [
    { text: 'TOTAL COST GHS', bold: true },
    { text: svaMoney(costTotal(form, 'Est')), bold: true, align: 'right' },
    { text: '', span: 3 },
    { text: 'TOTAL COST GHS', bold: true },
    { text: form.actualSubmittedAt || costTotal(form, 'Act') ? svaMoney(costTotal(form, 'Act')) : '', bold: true, align: 'right' },
    { text: '' },
  ]);
  closeTable();
  // Preserve full room for the status lines, signatures and footer.
  if (y > 226) {
    doc.addPage();
    y = sitePdfHeader(doc, 'SITE VISIT AUTHORIZATION · CONTINUED', logoDataUri) + 6;
  }
  const estimateLine = form.estimateApprovedAt
    ? `Estimate approved: ${form.estimateApprovedByName || 'Management'} · ${form.estimateApprovedAt.slice(0, 10)}`
    : 'Estimate: draft / awaiting Management approval';
  const actualLine = actualApproved
    ? `Actual approved: ${form.approvedByName || 'Management'} · ${(form.finalizedAt || '').slice(0, 10)}`
    : form.status === 'Finalized'
      ? 'Actual: legacy finalized record / spending unconfirmed'
      : form.actualSubmittedAt
      ? `Actual submitted: ${form.actualSubmittedByName || 'staff'} · ${form.actualSubmittedAt.slice(0, 10)}; awaiting approval`
      : 'Actual: not submitted / not approved';
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(...SITE_INK);
  doc.text(estimateLine.replace(' · ', ' | '), x0, y + 7);
  doc.text(actualLine.replace(' · ', ' | '), x0, y + 12);
  if (form.zeroCostReason && form.actualSubmittedAt) doc.text(`Zero-cost reason: ${form.zeroCostReason.slice(0, 100)}`, x0, y + 17);
  y += form.zeroCostReason && form.actualSubmittedAt ? 19 : 14;

  y += 14;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...SITE_INK);
  doc.text(preparerSignature ? 'Signed:' : 'Signed: .....................................', x0, y);
  doc.text(`Date: ${fmtLongDate(new Date().toISOString().slice(0, 10))}`, x0, y + 9);
  if (preparerSignature) pdfStampSignature(doc, x0 + doc.getTextWidth('Signed: '), y, 30, 10, preparerSignature);

  const rx = x0 + tableW - 72;
  doc.text(actualApproved && form.approvedByName ? `Approved by: ${form.approvedByName}` : 'Approved by: .....................................', rx, y);
  doc.text(actualApproved && form.approvedSignature ? 'Signed:' : 'Signed: .....................................', rx, y + 9);
  doc.text(actualApproved && form.finalizedAt ? `Date: ${fmtLongDate(form.finalizedAt.slice(0, 10))}` : 'Date: .....................................', rx, y + 18);
  if (actualApproved) {
    if (form.approvedSignature) pdfStampSignature(doc, rx + doc.getTextWidth('Signed: '), y + 9, 30, 10, form.approvedSignature);
  }

  // Real system-wide rule (2026-09-11): "any pdf documemnt in the system
  // should always have a time stamp of when it was generated and by
  // who" -- this is the 7th real PDF builder in the app, added after
  // that pass; kept consistent with all the others.
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    pdfGeneratedStamp(doc, generatedByName);
  }
  return doc;
}

export function siteVisitAuthFilename(visitDate: string): string {
  return `SiteVisitAuth_${visitDate}.pdf`;
}
