import { catalogSalesSize, commercialEstateName } from '../../../shared/lib/plotSizeCatalog';
import { jsPDF } from "jspdf";

import { receiptMoney as ghs } from "./receiptMoney";
import { pdfGeneratedStamp } from "../../../shared/lib/pdfReport";
import { pdfStampSignature } from "../../../shared/lib/pdfSignature";
import type { Config, Lead, Payment } from "../../../types/domain";

// Port of index.html's buildReceiptPDF()/pdfReceiptHeaderBand()/
// pdfReceiptRow() (index.html:17607-17780) -- same navy/gold branded
// layout: full-width navy header band with a gold rule, bill-to/issued-by
// two-column grid, a one-row payment-details table, a totals box (paid to
// date / balance / PAID IN FULL), payment-info + notes columns, and a
// signature line. Whoever's issuing the receipt is stamped above the
// "Authorized Signature" line with their own saved signature, if they
// have one (guarded by `if(issuerSignature)`, same as the real code --
// no signature is still a valid, correctly-rendered state).
const INK: [number, number, number] = [11, 30, 61];
const GOLD: [number, number, number] = [201, 162, 39];
const GOLD2: [number, number, number] = [232, 199, 102];
const DARK: [number, number, number] = [16, 24, 32];
const GRAY: [number, number, number] = [92, 114, 128];
const LINE: [number, number, number] = [222, 230, 234];
const PAPER: [number, number, number] = [250, 251, 252];

function fitText(doc: jsPDF, text: string, maxW: number): string {
  const s = String(text ?? "");
  if (!s) return "";
  if (doc.getTextWidth(s) <= maxW) return s;
  let t = s;
  while (t.length > 1 && doc.getTextWidth(`${t}…`) > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

function receiptRow(doc: jsPDF, x: number, y: number, colW: number, label: string, value: string) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.8);
  doc.setTextColor(...GRAY);
  doc.text(label.toUpperCase(), x, y);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...DARK);
  doc.text(fitText(doc, value, colW), x, y + 4.8);
}

function headerBand(
  doc: jsPDF,
  pageW: number,
  ref: string,
  dateStr: string,
  companyName: string,
  clientNo: string | null,
): number {
  const bandH = 40;
  doc.setFillColor(...INK);
  doc.rect(0, 0, pageW, bandH, "F");
  doc.setFillColor(...GOLD);
  doc.rect(0, bandH, pageW, 1.1, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(21);
  doc.setTextColor(255, 255, 255);
  doc.text("PAYMENT RECEIPT", 14, 19);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...GOLD2);
  doc.text(companyName, 14, 27);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(205, 213, 222);
  doc.text(clientNo ? `Receipt No. ${ref}  •  Client No. ${clientNo}` : `Receipt No. ${ref}`, 14, 34);
  doc.text(dateStr, pageW - 14, 34, { align: "right" });
  return bandH + 1.1;
}

export interface BuildReceiptParams {
  clientName: string;
  payment: Payment;
  lead: Lead | null;
  receiptNumber: string;
  config: Config;
  paidAsOf?: number | null;
  balanceAsOf?: number | null;
  contractTotalAsOf?: number | null;
  issuerSignature?: string | null;
  issuerName?: string | null;
  // Immutable history captured with the approval, or null if unavailable.
  paymentHistory?: Payment[] | null;
}

export function buildReceiptPdf({
  clientName,
  payment,
  lead,
  receiptNumber,
  config,
  paidAsOf,
  balanceAsOf,
  contractTotalAsOf,
  issuerSignature,
  issuerName,
  paymentHistory,
}: BuildReceiptParams): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const ref = receiptNumber;
  const dateStr = payment.date
    ? new Date(`${payment.date}T00:00:00`).toLocaleDateString("en-GB")
    : new Date().toLocaleDateString("en-GB");
  const catalogPlot = catalogSalesSize(lead?.plotType);
  if (catalogPlot && (!lead?.salesEstateKey || !Number.isSafeInteger(lead.noPlots) || lead.noPlots < 1)) {
    throw new Error("The linked plot details could not be verified. Refresh the receipt and try again.");
  }
  const siteName = catalogPlot && lead?.salesEstateKey ? commercialEstateName(lead.salesEstateKey) : config.quoteSiteName || "Royal Palm Enclave, Tsopoli";
  const companyName = config.quoteCompanyName || "Trulander JSF Limited";
  const L = 14;
  const R = 196;
  const colW = (R - L - 10) / 2;
  const colLx = L;
  const colRx = L + colW + 10;

  doc.setFillColor(...PAPER);
  doc.rect(0, 0, pageW, pageH, "F");
  let y = headerBand(doc, pageW, ref, dateStr, companyName, lead?.clientNo ?? null);
  doc.setTextColor(...DARK);
  y += 10;
  if (config.companyTin) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...GRAY);
    doc.text(`Tax ID: ${config.companyTin}`, L, y);
    y += 7;
  } else {
    y += 2;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...INK);
  doc.text("BILL TO", colLx, y);
  doc.text("ISSUED BY", colRx, y);
  doc.setDrawColor(...GOLD);
  doc.setLineWidth(0.6);
  doc.line(colLx, y + 1.5, colLx + 16, y + 1.5);
  doc.line(colRx, y + 1.5, colRx + 16, y + 1.5);
  y += 8;
  const rowH = 10.5;
  // lead.noPlots is a full-plot-equivalent count (0.5 = one Half Plot,
  // see previewGrandTotal's own comment in pipelineLogic.ts) -- a client-
  // facing receipt reads better showing how many of the ACTUAL type they
  // bought ("Half Plot x 1", not the confusing "Half Plot x 0.5"), so
  // this converts back to qty-of-type for display only.
  const eqPerUnit = lead?.plotType === "Half Plot" ? 0.5 : 1;
  const qtyOfType = lead ? (lead.noPlots || eqPerUnit) / eqPerUnit : 1;
  const billRows: [string, string][] = [
    ["Name", clientName],
    ["Plot", lead ? `${(catalogPlot?.pdfLabel ?? (lead.plotType || "Plot"))} × ${qtyOfType}` : "—"],
    ["Phone", lead?.contact ?? "—"],
  ];
  const issuedRows: [string, string][] = [
    ["Name", companyName],
    ["Address", config.quoteFooterAddress || siteName],
    ["Phone", config.companyPhone || "—"],
    ["Email", config.companyEmail || "—"],
  ];
  for (let i = 0; i < billRows.length; i++) {
    receiptRow(doc, colLx, y + i * rowH, colW, billRows[i][0], billRows[i][1]);
  }
  for (let i = 0; i < issuedRows.length; i++) {
    receiptRow(doc, colRx, y + i * rowH, colW, issuedRows[i][0], issuedRows[i][1]);
  }
  y += 4 * rowH + 4;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...INK);
  doc.text("PAYMENT DETAILS", L, y);
  doc.setDrawColor(...GOLD);
  doc.line(L, y + 1.5, L + 16, y + 1.5);
  y += 6;
  const tblX = [L, L + 78, L + 110, L + 152];
  const tblW = [78, 32, 42, 30];
  doc.setFillColor(...INK);
  doc.rect(L, y, R - L, 8, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.setTextColor(255, 255, 255);
  doc.text("PAYMENT", tblX[0] + 3, y + 5.3);
  doc.text("METHOD", tblX[1] + 3, y + 5.3);
  doc.text("TRANSACTION REF.", tblX[2] + 3, y + 5.3);
  doc.text("AMOUNT", tblX[3] + tblW[3] - 3, y + 5.3, { align: "right" });
  y += 8;
  const grand = contractTotalAsOf ?? 0;
  const desc = lead ? `Installment toward ${catalogPlot?.pdfLabel ?? lead.plotType ?? "plot"} — ${siteName}` : "Payment received";
  const reference = payment.referenceNumber?.trim() || "Not provided";
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.rect(L, y, R - L, 11);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...DARK);
  doc.text(fitText(doc, desc, tblW[0] - 6), tblX[0] + 3, y + 6.8);
  doc.text(fitText(doc, payment.paymentMethod ?? "—", tblW[1] - 6), tblX[1] + 3, y + 6.8);
  doc.text(fitText(doc, reference, tblW[2] - 6), tblX[2] + 3, y + 6.8);
  doc.setFont("helvetica", "bold");
  doc.text(ghs(payment.amount), tblX[3] + tblW[3] - 3, y + 6.8, { align: "right" });
  y += 11 + 4;

  const hasBalanceSnapshot = paidAsOf != null && balanceAsOf != null && contractTotalAsOf != null;
  const paid = paidAsOf ?? 0;
  const bal = balanceAsOf ?? 0;
  if (hasBalanceSnapshot) {
    const boxX = tblX[2];
    const totRows: [string, string, boolean][] = [
      ["Total contract price", ghs(grand), false],
      ["Paid at approval", ghs(paid), false],
      [bal <= 0 ? "Status" : "Balance at approval", bal <= 0 ? "PAID IN FULL" : ghs(bal), true],
    ];
    totRows.forEach((row, i) => {
      const ry = y + i * 7.8;
      if (i > 0) {
        doc.setDrawColor(...LINE);
        doc.line(boxX, ry - 5.2, R, ry - 5.2);
      }
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8.5);
      doc.setTextColor(...GRAY);
      doc.text(row[0], boxX + 3, ry);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(row[2] ? 11 : 9.5);
      if (row[2]) doc.setTextColor(...GOLD);
      else doc.setTextColor(...DARK);
      doc.text(row[1], R - 3, ry, { align: "right" });
    });
    y += 3 * 7.8 + 8;
  } else {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...GRAY);
    doc.text("Balances at approval could not be verified.", L, y);
    y += 10;
  }

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.setTextColor(...INK);
  doc.text("PAYMENT INFORMATION", colLx, y);
  doc.text("NOTES", colRx, y);
  doc.setDrawColor(...GOLD);
  doc.line(colLx, y + 1.5, colLx + 16, y + 1.5);
  doc.line(colRx, y + 1.5, colRx + 16, y + 1.5);
  y += 8;
  const balNow = bal;
  let receiptStatus = "PAYMENT APPROVED";
  if (hasBalanceSnapshot) receiptStatus = balNow <= 0 ? "PAID IN FULL" : "PARTIAL PAYMENT";
  const payRows: [string, string][] = [
    ["Payment Method", payment.paymentMethod ?? "—"],
    ["Transaction Ref.", reference],
    ["Payment Date", dateStr],
    ["Status", receiptStatus],
  ];
  payRows.forEach((row, i) => {
    receiptRow(doc, colLx, y + i * rowH, colW, row[0], row[1]);
  });

  const notes = [
    config.receiptThanksText ||
      "Thank you. This receipt confirms that the payment above was received and applied to your account.",
    "Please keep this document for your records.",
  ];
  if (lead && !hasBalanceSnapshot)
    notes.push(
      "The historic balance for this payment is unavailable. This receipt confirms the payment shown and does not restate your current balance.",
    );
  notes.push(`For inquiries, contact us at ${config.companyEmail || config.companyPhone || "the office"}`);
  let ny = y;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(...DARK);
  notes.forEach((n) => {
    doc.setFillColor(...GOLD);
    doc.circle(colRx + 1, ny - 1.4, 0.8, "F");
    const lines = doc.splitTextToSize(n, colW - 6);
    doc.text(lines, colRx + 5, ny);
    ny += lines.length * 4.2 + 2.4;
  });
  y = Math.max(y + 4 * rowH, ny) + 6;

  const history = paymentHistory ?? [];
  const footerLimit = pageH - 30;
  function startHistoryPage() {
    doc.addPage();
    doc.setFillColor(...PAPER);
    doc.rect(0, 0, pageW, pageH, "F");
    y = 20;
  }
  if (history.length) {
    const headerH = 7;
    const rowStep = 6.4;
    const hX = [L, L + 32, L + 112, L + 150];
    function historyHeader(continued: boolean) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10);
      doc.setTextColor(...INK);
      doc.text(continued ? "PAYMENT HISTORY AT APPROVAL (CONTINUED)" : "PAYMENT HISTORY AT APPROVAL", L, y);
      doc.setDrawColor(...GOLD);
      doc.line(L, y + 1.5, L + 16, y + 1.5);
      y += 6;
      doc.setFillColor(...INK);
      doc.rect(L, y, R - L, headerH, "F");
      doc.setFontSize(7);
      doc.setTextColor(255, 255, 255);
      doc.text("DATE", hX[0] + 3, y + 4.8);
      doc.text("METHOD / REFERENCE", hX[1] + 3, y + 4.8);
      doc.text("RECEIPT NO.", hX[2] + 3, y + 4.8);
      doc.text("AMOUNT", R - 3, y + 4.8, { align: "right" });
      y += headerH;
    }
    if (y + 6 + headerH + rowStep > footerLimit) startHistoryPage();
    historyHeader(false);
    history.forEach((p, i) => {
      if (y + rowStep > footerLimit) {
        startHistoryPage();
        historyHeader(true);
      }
      if (i % 2 === 1) {
        doc.setFillColor(243, 245, 247);
        doc.rect(L, y, R - L, rowStep, "F");
      }
      const rowY = y + 4.4;
      const pDate = p.date ? new Date(`${p.date}T00:00:00`).toLocaleDateString("en-GB") : "—";
      doc.setFont("helvetica", p.id === payment.id ? "bold" : "normal");
      doc.setFontSize(7.6);
      doc.setTextColor(...DARK);
      doc.text(pDate, hX[0] + 3, rowY);
      doc.text(
        fitText(doc, `${p.paymentMethod ?? "—"}${p.referenceNumber ? ` · ${p.referenceNumber}` : ""}`, 74),
        hX[1] + 3,
        rowY,
      );
      doc.text(fitText(doc, p.receiptNumber ?? "—", 32), hX[2] + 3, rowY);
      doc.setFont("helvetica", "bold");
      doc.text(ghs(p.amount), R - 3, rowY, { align: "right" });
      y += rowStep;
    });
    y += 6;
  } else {
    if (y + 7 > footerLimit) startHistoryPage();
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...GRAY);
    doc.text("Payment history at approval is unavailable.", L, y);
    y += 7;
  }

  if (issuerSignature) pdfStampSignature(doc, L, y - 2, 40, 14, issuerSignature);
  doc.setDrawColor(...GOLD);
  doc.setLineWidth(0.6);
  doc.line(L, y, L + 65, y);
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...GRAY);
  doc.text("Authorized Signature", L, y);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(...GRAY);
  doc.text(`${companyName} — ${siteName}`, L, pageH - 8);

  pdfGeneratedStamp(doc, issuerName);
  return doc;
}

