"use client";

import { jsPDF } from 'jspdf';
import { today } from '../../../shared/lib/format';
import { pdfGeneratedStamp } from '../../../shared/lib/pdfReport';
import { pdfStampSignature } from '../../../shared/lib/pdfSignature';
import type { Config } from '../../../types/domain';
import { quoteMoney, type QuotationTotals } from './quotationLogic';

import { greenBar, greenTable, kv, QRED, quoteBg, themeFromConfig, type QuotationClientInfo } from './quotationPdf';

export function buildStandardQuotationPricingPdf(q: QuotationTotals, qtyOfType: number, client: QuotationClientInfo, config: Config, logoDataUri: string | null, preparedByName: string, preparerSignature: string | null, options?: { compress?: boolean; plotType?: 'Full Plot' | 'Half Plot' }): jsPDF {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', ...(options?.compress !== undefined ? { compress: options.compress } : {}) });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const generatedAt = new Date();
  const dateStr = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Accra' }).format(generatedAt);
  const siteName = config.quoteSiteName || 'P.O Box CO3644, Tema, Accra-Ghana';
  const companyName = config.quoteCompanyName || 'Trulander JSF Limited';
  // Real user ask (2026-09-11): "when we select full payment for a
  // cleint, the quotation with payment schedule text at the top
  // shouldnt be there since the person isnt doing installemnt" -- the
  // "with Payment Plan Schedule" half of the title only makes sense when
  // there actually IS a schedule (q.planMonths set); an outright payer
  // gets none of the greenTable rows below, so the title shouldn't
  // promise one either.
  const docType = q.planMonths ? config.quoteDocTypeText || 'Quotation with Payment Plan Schedule' : 'Quotation';
  const theme = themeFromConfig(config);
  quoteBg(doc, pageW, pageH, theme);

  if (logoDataUri) {
    try {
      doc.addImage(logoDataUri, 'PNG', 12, 10, 26, 26);
    } catch {
      // A malformed or unloaded logo shouldn't block the rest of the document.
    }
  }
  doc.setFont('times', 'bold');
  doc.setFontSize(20);
  doc.setTextColor(20, 20, 20);
  doc.text(companyName, 44, 22);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 112, 133);
  doc.text(siteName, 44, 29);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(20, 20, 20);
  const typeLines: string[] = doc.splitTextToSize(docType, 60);
  typeLines.forEach((line, i) => doc.text(line, pageW - 12, 15 + i * 5, { align: 'right' }));

  let y = 43;
  const leftX = 14;
  const rightX = 110;
  const leftColWidth = rightX - leftX - 4;
  const rightColWidth = pageW - 12 - rightX;
  // Read against whichever base the client actually chose (net alone, or
  // net+interest) -- same reasoning as technicalQuotationPdf.ts's own
  // depositBase, otherwise this reads as some other percentage than 30%
  // whenever interest was included.
  const depositBasis = q.depositMode === 'none' ? 'No deposit' : q.depositMode === 'amount' ? 'Fixed agreed amount' : `${q.depositPercent ?? 0}% of ${q.depositIncludesInterest ? 'net + interest' : 'net'}`;
  const units = qtyOfType;
  const leftRows: [string, string][] = [
    ['Customer Name', client.name],
    ['Address', client.address?.trim() || ''],
    ['Contact / Phone', client.contact?.trim() || ''],
    ['Email', client.email?.trim() || ''],
    ...(q.planMonths ? [['Deposit basis', depositBasis] as [string, string]] : []),
  ].filter((row) => Boolean(row[1])) as [string, string][];
  if (units > 0) {
    const perPlot = (total: number) => quoteMoney(total / units);
    // A rounded average is not a promised price for each indivisible plot.
    const perPlotLabel = (total: number, title: string) => {
      const minor = Math.round(total * 100);
      return Number.isInteger(minor / units) ? title + ' / plot' : 'Avg. ' + title.toLowerCase() + ' / plot';
    };
    leftRows.push([perPlotLabel(q.listTotal, 'Original'), perPlot(q.listTotal)]);
    if (q.discountTotal > 0) {
      leftRows.push([perPlotLabel(q.net, 'Discounted'), perPlot(q.net)]);
      leftRows.push([perPlotLabel(q.discountTotal, 'Discount'), perPlot(q.discountTotal)]);
    }
    if (q.planMonths) leftRows.push([perPlotLabel(q.interestTotal, 'Interest'), perPlot(q.interestTotal)]);
    leftRows.push([perPlotLabel(q.grand, 'Final'), perPlot(q.grand)]);
  }
  const rightRows: [string, string, [number, number, number] | null][] = [
    ['Date:', dateStr, null],
    q.planMonths ? ['Credit Period months', String(q.planMonths), QRED] : ['Payment Type', 'Outright payment', QRED],
    ['No. of plots', String(qtyOfType), QRED],
    ...(options?.plotType ? [['Plot size', options.plotType === 'Half Plot'
      ? `${config.techHalfPlotLengthFt} x ${config.techHalfPlotWidthFt} ft`
      : `${config.techFullPlotLengthFt} x ${config.techFullPlotWidthFt} ft`, null] as [string, string, null]] : []),
    ['List total', quoteMoney(q.listTotal), null],
    ...(q.standardDiscountTotal ? ([['Company discount', quoteMoney(q.standardDiscountTotal), null]] as [string, string, [number, number, number] | null][]) : []),
    ...(q.additionalDiscountTotal ? ([['Additional discount', quoteMoney(q.additionalDiscountTotal), null]] as [string, string, [number, number, number] | null][]) : []),
    ['Net after discount', quoteMoney(q.net), null],
    // Was (q.interestTotal || 0) / qtyOfType -- for 1.5+ plots that showed
    // only a single unit's interest (e.g. GHS 3,000) next to a "Cost with
    // Interest" that quietly still divided the REAL, correctly-scaled
    // total (GHS 4,500 for 1.5 units) back down by qtyOfType too, so
    // neither row read as the actual interest charged on the deal.
    // Unlike Plot Price/Discount, which are genuinely meaningful as a
    // per-unit reference figure, interest is a whole-deal finance charge
    // -- shown as the real total here, matching what the Total row below
    // already (correctly) includes.
    ...(q.planMonths ? [['Total interest', quoteMoney(q.interestTotal), null] as [string, string, [number, number, number] | null]] : []),
    ['Final payable', quoteMoney(q.grand), null],
  ];
  let ly = y;
  leftRows.forEach((r) => {
    const n = kv(doc, leftX, ly, r[0], r[1], null, leftColWidth, theme);
    ly += n > 1 ? n * 4.1 + 3.7 : 7.2;
  });
  let ry = y;
  rightRows.forEach((r) => {
    const n = kv(doc, rightX, ry, r[0], r[1], r[2], rightColWidth, theme);
    ry += n > 1 ? n * 4.1 + 3.7 : 7.2;
  });
  y = Math.max(ly, ry) + 5;

  if (y + 17 + (q.planMonths ? (q.schedule.length + 2) * 7 : 0) > 276) {
    doc.addPage(); quoteBg(doc, pageW, pageH, theme); y = 18;
  }
  if (q.planMonths) {
    y = greenBar(
      doc,
      y,
      pageW,
      [
        { label: 'Total Value', value: quoteMoney(q.grand) },
        { label: 'Deposit', value: quoteMoney(q.deposit) },
        { label: 'Balance', value: quoteMoney(q.balance) },
        { label: 'Monthly Due', value: q.depositMode === 'none' && q.schedule.some(row => row.payment !== q.monthlyDue) ? 'See schedule' : quoteMoney(q.monthlyDue) },
      ],
      theme
    );
    y = greenTable(doc, y, pageW, q.schedule, theme);
  } else {
    y = greenBar(doc, y, pageW, [{ label: 'Total Due (Outright)', value: quoteMoney(q.grand) }], theme);
  }
  y += 4;

  if (y > 265) {
    doc.addPage();
    quoteBg(doc, pageW, pageH, theme);
    y = 20;
  }
  const notesStartY = y;
  const notes = (config.quoteNotesText || '')
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(20, 20, 20);
  if (notes.length) { doc.text('Note:', 14, y); y += 4.5; }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(80, 90, 84);
  notes.forEach((n, i) => {
    const lines: string[] = doc.splitTextToSize(`${i + 1}. ${n}`, 88);
    doc.text(lines, 14, y);
    y += lines.length * 3.2;
  });
  const totalsX = 115;
  let ty = notesStartY;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(20, 20, 20);
  const totalsRows: [string, string][] = [
    ['Total Monthly Payments', quoteMoney(q.balance)],
    ['Advance Payment', quoteMoney(q.deposit)],
    ['Total Invoice Amount', quoteMoney(q.grand)],
  ];
  totalsRows.forEach((r, i) => {
    doc.text(r[0], totalsX, ty + i * 7);
    doc.text(r[1], pageW - 12, ty + i * 7, { align: 'right' });
  });
  y = Math.max(y, ty + totalsRows.length * 7) + 7;

  if (y > 260) {
    doc.addPage();
    quoteBg(doc, pageW, pageH, theme);
    y = 20;
  }
  // Prepared-by signoff -- whoever's signed in and generating this quote,
  // stamped with their own saved signature (same per-staff signature used
  // on the payment receipt and leave letter), so every quotation carries a
  // genuine personal signoff rather than just a name printed in text.
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(20, 20, 20);
  doc.text('Prepared by:', 14, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(preparedByName, 45, y);
  if (preparerSignature) pdfStampSignature(doc, 95, y - 9, 28, 12, preparerSignature);
  y += 13;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(20, 20, 20);
  doc.text('Offer Acceptance', 14, y);
  y += 6.5;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text('Name......................................................', 14, y);
  doc.text('Signature............................................', 95, y);
  doc.text('Date .............................', 165, y);
  y += 8;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  const landNote = config.quoteLandNoteText?.trim();
  const landLines: string[] = landNote ? doc.splitTextToSize(`Note: ${landNote}`, pageW - 24) : [];
  if (landLines.length) doc.text(landLines, 14, y);
  y += landLines.length * 4;

  // Real user-reported bug (screenshot): the land note above and the
  // "Thank you"/footer-address lines below used to sit on two completely
  // independent coordinate systems -- this note flows down from `y`
  // (grows with however many lines quoteLandNoteText wraps to), while the
  // footer was pinned to fixed offsets from the page bottom (pageH-16/
  // pageH-11) regardless. Once the note ran long enough to reach that
  // fixed zone, the two silently overlapped mid-word. Anchoring the
  // footer to whichever is LOWER -- its usual fixed spot, or a real gap
  // below wherever the note actually ended -- means it only ever moves
  // down to make room, never sits on top of real content.
  let footerY = Math.max(pageH - 16, y + 8);
  if (footerY > pageH - 8) {
    doc.addPage();
    quoteBg(doc, pageW, pageH, theme);
    footerY = pageH - 16;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(...theme.dark);
  doc.text('Thank you for your business!', pageW / 2, footerY, { align: 'center' });
  doc.setFontSize(8);
  doc.setTextColor(120, 130, 124);
  doc.text(config.quoteFooterAddress || '', pageW / 2, footerY + 5, { align: 'center' });

  pdfGeneratedStamp(doc, preparedByName, { generatedAt, timeZone: 'Africa/Accra' });
  return doc;
}

export function quotationFilename(clientName: string): string {
  return `Quotation_${clientName.replace(/\s+/g, '_')}_${today()}.pdf`;
}

