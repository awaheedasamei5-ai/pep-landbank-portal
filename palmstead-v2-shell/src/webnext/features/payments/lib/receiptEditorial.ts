import { catalogSalesSize, commercialEstateName } from '../../../shared/lib/plotSizeCatalog';
import { jsPDF } from "jspdf";
import { receiptMoney as ghs } from "./receiptMoney";
import { pdfStampSignature } from "../../../shared/lib/pdfSignature";
import type { BuildReceiptParams } from "./receiptPdf";

const left = 17, right = 193, bottom = 276;
const ink = "#182421", quiet = "#47514E", hair = "#CDD4D1";

function txt(doc: jsPDF, text: string, x: number, y: number, opt: {
  size?: number; bold?: boolean; right?: boolean; max?: number; quiet?: boolean;
} = {}) {
  const { size = 10, bold = false, right: alignRight = false, max, quiet: muted } = opt;
  doc.setFont("ReceiptSans", bold ? "bold" : "normal");
  doc.setFontSize(size);
  if (max) {
    const width = doc.getTextWidth(text);
    if (width > max) doc.setFontSize(size * max / width);
  }
  doc.setTextColor(muted ? quiet : ink);
  doc.text(text, x, y, { align: alignRight ? "right" : "left" });
}

function rule(doc: jsPDF, y: number, strong = false, end = right) {
  doc.setLineWidth(strong ? 0.37 : 0.19);
  doc.setDrawColor(strong ? ink : hair);
  doc.line(left, y, end, y);
}

function dateOnly(value?: string) {
  if (!value) return "Not recorded";
  const d = new Date(value.length === 10 ? value + "T00:00:00Z" : value);
  return Number.isNaN(d.valueOf()) ? "Not recorded" : new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", year: "numeric", timeZone: "Africa/Accra",
  }).format(d);
}

type EditorialParams = BuildReceiptParams & {
  standardDimensions?: { fullLength?: number | null; fullWidth?: number | null; halfLength?: number | null; halfWidth?: number | null };
};

export function buildEditorialFinanceReceipt(p: EditorialParams, fonts: { regular: string; bold: string }): jsPDF {
  const { payment, lead, config } = p;
  const doc = new jsPDF({ unit: "mm", format: "a4", putOnlyUsedFonts: true });
  doc.addFileToVFS("ReceiptSans-Regular.ttf", fonts.regular);
  doc.addFileToVFS("ReceiptSans-Bold.ttf", fonts.bold);
  doc.addFont("ReceiptSans-Regular.ttf", "ReceiptSans", "normal");
  doc.addFont("ReceiptSans-Bold.ttf", "ReceiptSans", "bold");
  const company = config.quoteCompanyName || "Trulander JSF Limited";
  const site = catalogSalesSize(lead?.plotType) && lead?.salesEstateKey ? commercialEstateName(lead.salesEstateKey) : config.quoteSiteName || "Royal Palm Enclave, Tsopoli";
  const { paidAsOf, balanceAsOf, contractTotalAsOf } = p;
  const verified = typeof paidAsOf === "number" && Number.isFinite(paidAsOf)
    && typeof balanceAsOf === "number" && Number.isFinite(balanceAsOf)
    && typeof contractTotalAsOf === "number" && Number.isFinite(contractTotalAsOf);
  function logo() {
    const image = config.receiptLogoImage;
    if (!image) return;
    try {
      const { width, height } = doc.getImageProperties(image);
      const ratio = Math.min(36 / width, 16 / height);
      doc.addImage(image, right - width * ratio, 14, width * ratio, height * ratio);
    } catch { /* Text letterhead remains available. */ }
  }
  const label = (t: string, x: number, y: number, alignRight = false) =>
    txt(doc, t, x, y, { size: 7.6, quiet: true, right: alignRight });

  logo();
  txt(doc, company, left, 22, { bold: true, max: 111 });
  txt(doc, site, left, 29, { size: 9, quiet: true, max: 111 });
  if (config.companyTin) txt(doc, `Tax ID: ${config.companyTin}`, left, 36, { size: 8.5, quiet: true, max: 111 });
  const metadata = [["Receipt no.", p.receiptNumber], ["Client ID", lead?.clientNo ?? "Not recorded"], ["Payment date", dateOnly(payment.date)]];
  metadata.forEach(([key, value], i) => {
    label(key, left, 54 + i * 7);
    txt(doc, value, 85, 54 + i * 7, { right: true, bold: true, size: 9, max: 40 });
  });
  label("PAYMENT RECEIPT / RECEIVED FROM", right, 96, true);
  txt(doc, p.clientName, right, 117, { right: true, bold: true, size: 36, max: right - left });
  rule(doc, 127, true);
  label("PAYMENT METHOD", left, 138);
  label("AMOUNT RECEIVED", right, 138, true);
  txt(doc, payment.paymentMethod ?? "Not recorded", left, 146, { bold: true, max: 65 });
  txt(doc, ghs(payment.amount), right, 151, { right: true, bold: true, size: 25, max: 100 });
  rule(doc, 157);
  label("TRANSACTION REFERENCE", left, 166);
  label("REMAINING BALANCE AT APPROVAL", right, 166, true);
  txt(doc, payment.referenceNumber || "Not provided", left, 174, { size: 9.5, bold: true, max: 90 });
  txt(doc, verified ? ghs(balanceAsOf) : "Not verified", right, 174, { right: true, size: 13, bold: true, max: 62 });
  rule(doc, 182, true);

  const plotType = lead?.plotType;
  const plotQty = lead?.noPlots;
  const catalogPlot = catalogSalesSize(plotType);
  if (catalogPlot && (!lead?.salesEstateKey || !Number.isSafeInteger(plotQty) || !plotQty || plotQty < 1)) {
    throw new Error("The linked plot details could not be verified. Refresh the receipt and try again.");
  }
  const quantity = typeof plotQty === "number" && Number.isFinite(plotQty) && plotQty > 0
    ? new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(plotQty / (plotType === "Half Plot" ? 0.5 : 1))
    : null;
  const [length, width] = catalogPlot ? [catalogPlot.lengthFt, catalogPlot.widthFt] : plotType === "Half Plot" ? [p.standardDimensions?.halfLength, p.standardDimensions?.halfWidth]
    : plotType === "Full Plot" ? [p.standardDimensions?.fullLength, p.standardDimensions?.fullWidth] : [null, null];
  const validDimension = (value: unknown): value is number =>
    typeof value === "number" && Number.isFinite(value) && value > 0;
  const dims = validDimension(length) && validDimension(width) ? `${length} x ${width} ft` : "Not recorded";
  label("PLOT TYPE / QUANTITY", left, 191);
  label(catalogPlot ? "QUOTED SIZE*" : "STANDARD SIZE*", 79, 191);
  label("PAYMENT PLAN", 139, 191);
  txt(doc, plotType ? [catalogPlot ? "Plot" : plotType, quantity && `x ${quantity}`].filter(Boolean).join(" ") : "Not recorded", left, 198, { bold: true, max: 54 });
  txt(doc, dims, 79, 198, { bold: true, max: 46 });
  txt(doc, lead?.paymentPlan || "Not recorded", 139, 198, { bold: true, max: 54 });
  txt(doc, catalogPlot && lead?.salesEstateKey ? `*Quoted at ${commercialEstateName(lead.salesEstateKey)}, not a survey measurement.` : "*Current configured standard size, not an allocated parcel measurement.", left, 210, { quiet: true, size: 8.5 });
  if (p.issuerSignature) pdfStampSignature(doc, left, 234, 48, 11, p.issuerSignature);
  rule(doc, 234, true, 71);
  txt(doc, "Authorized signature", left, 240, { bold: true, size: 9 });
  if (p.issuerName) txt(doc, `Prepared by: ${p.issuerName}`, left, 246, { quiet: true, size: 8.5, max: 105 });
  txt(doc, "Account breakdown: page 2", right, 246, { right: true, quiet: true, size: 8.5 });
  txt(doc, "Editorial copy of the recorded receipt", right, 253, { right: true, quiet: true, size: 8.5 });
  txt(doc, "Thank you for your payment. Please keep this receipt for your records.", left, 260, { quiet: true, size: 9 });
  const contact = config.companyEmail || config.companyPhone;
  if (contact) txt(doc, contact, left, 267, { quiet: true, size: 8.5, max: 160 });

  doc.addPage();
  logo();
  label("RECEIPT SUPPORT / ACCOUNT RECORD", left, 21);
  txt(doc, "Account detail", right, 44, { bold: true, right: true, size: 33 });
  rule(doc, 52, true);
  label("ACCOUNT AT APPROVAL", left, 63);
  txt(doc, [p.receiptNumber, lead?.clientNo].filter(Boolean).join(" / "), right, 63, { right: true, size: 8.5, max: 97 });
  rule(doc, 68);
  if (verified) {
    [["CONTRACT TOTAL", ghs(contractTotalAsOf)], ["TOTAL PAID", ghs(paidAsOf)], ["REMAINING", ghs(balanceAsOf)]].forEach(([key, value], i) => {
      const x = [left, 78, right][i];
      label(key, x, 77, i === 2);
      txt(doc, value, x, 87, { bold: true, size: 14, right: i === 2, max: 54 });
    });
  } else {
    txt(doc, "Historical balances for this payment could not be verified.", left, 83, { quiet: true });
    txt(doc, "This receipt confirms the payment shown, not the current balance.", left, 91, { quiet: true });
  }
  const rows = (p.paymentHistory ?? []).filter(row => row.id !== payment.id && row.leadId === payment.leadId);
  function historyHeader(y: number, continued = false) {
    txt(doc, continued ? "Earlier payments at approval (continued)" : "Earlier payments at approval", left, y, { bold: true, size: 15 });
    rule(doc, y + 9, true);
    label("PAYMENT DATE", left, y + 15);
    label("METHOD", 58, y + 15);
    label("RECEIPT NO.", 108, y + 15);
    label("AMOUNT", right, y + 15, true);
    rule(doc, y + 19);
    return y + 19;
  }
  let y = historyHeader(111);
  if (!rows.length) txt(doc, p.paymentHistory ? "No earlier payments at approval." : "Payment history at approval is unavailable.", left, y + 7, { quiet: true });
  for (const row of rows) {
    if (y + 9 > bottom - 5) {
      doc.addPage();
      y = historyHeader(23, true);
    }
    txt(doc, dateOnly(row.date), left, y + 6, { size: 8.5, max: 34 });
    txt(doc, row.paymentMethod ?? "Not recorded", 58, y + 6, { size: 8.5, max: 44 });
    txt(doc, row.receiptNumber ?? "-", 108, y + 6, { size: 8.5, max: 40 });
    txt(doc, ghs(row.amount), right, y + 6, { size: 9, bold: true, right: true, max: 41 });
    y += 9;
    rule(doc, y);
  }
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    rule(doc, 280, true);
    txt(doc, company.toUpperCase(), left, 286, { quiet: true, size: 7.5, max: 94 });
    txt(doc, `${p.receiptNumber} / ${page} OF ${pageCount}`, right, 286, { right: true, quiet: true, size: 7.5, max: 77 });
  }
  doc.setPage(1);
  return doc;
}
