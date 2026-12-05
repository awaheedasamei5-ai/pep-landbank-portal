import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

import { buildTransportInstructionRows, type TransportPayee } from "./transport-instruction";
import type { TransportPdfInput } from "./transport-pdf";

const money = (pesewas: number) => `GHS ${(pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function buildTransportInstructionPdf(
  report: TransportPdfInput,
  payeesByProfile: Record<string, TransportPayee | undefined>,
): jsPDF {
  const rows = buildTransportInstructionRows(report, payeesByProfile);
  const ready = rows.filter((row) => row.ready);
  const exceptions = rows.filter((row) => !row.ready && row.outstandingPesewas > 0);
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const navy: [number, number, number] = [20, 36, 54];
  const orange: [number, number, number] = [219, 80, 46];
  doc.setFillColor(...navy); doc.rect(0, 0, 297, 36, "F");
  doc.setFillColor(...orange); doc.rect(0, 0, 3, 36, "F");
  doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(15);
  doc.text("TRULANDER JSF LIMITED", 15, 15);
  doc.setFontSize(12); doc.text("TRANSPORT PAYMENT PREPARATION", 282, 15, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(8);
  doc.text(`${report.month}  |  Schedule ${report.reference?.slice(0, 8).toUpperCase()}  |  Generated ${new Date().toLocaleString("en-GB", { timeZone: "Africa/Accra" })} Ghana time`, 15, 25);
  doc.text("INTERNAL REVIEW COPY - NOT A BANK INSTRUCTION OR PAYMENT RECEIPT", 282, 25, { align: "right" });
  doc.setTextColor(...navy); doc.setFont("helvetica", "bold"); doc.setFontSize(9);
  doc.text(`READY TO VERIFY  ${ready.length} lines`, 15, 46);
  doc.text(`READY AMOUNT  ${money(ready.reduce((sum, row) => sum + row.outstandingPesewas, 0))}`, 105, 46);
  doc.text(`LINES NEED SETUP  ${exceptions.length}`, 220, 46);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8);
  doc.text("Only unpaid portions of approved weeks appear below. Confirm bank details with the payee and independently verify any transfer.", 15, 53);
  autoTable(doc, {
    startY: 60, margin: { left: 15, right: 15, bottom: 23 },
    head: [["PAYOUT DATE", "PAYEE", "BANK", "ACCOUNT (MASKED)", "APPROVED", "RECORDED PAID", "TO VERIFY"]],
    body: ready.map((row) => [row.payoutDate, row.name, row.bank, row.account,
      money(row.scheduledPesewas), money(row.recordedPaidPesewas), money(row.outstandingPesewas)]),
    theme: "grid", rowPageBreak: "avoid", headStyles: { fillColor: navy, fontSize: 7 },
    styles: { font: "helvetica", fontSize: 7.5, cellPadding: 2.5, overflow: "linebreak" },
    alternateRowStyles: { fillColor: [247, 249, 250] },
  });
  if (exceptions.length) {
    doc.addPage(); doc.setTextColor(...navy); doc.setFont("helvetica", "bold"); doc.setFontSize(12);
    doc.text("PAYEE SETUP EXCEPTIONS", 15, 24);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8);
    doc.text("These amounts are excluded from the ready-to-verify total until Finance completes bank details.", 15, 31);
    autoTable(doc, { startY: 39, margin: { left: 15, right: 15, bottom: 23 },
      head: [["PAYOUT DATE", "PAYEE", "OUTSTANDING", "REASON"]],
      body: exceptions.map((row) => [row.payoutDate, row.name, money(row.outstandingPesewas), row.reason]),
      theme: "striped", headStyles: { fillColor: navy, fontSize: 8 }, styles: { fontSize: 8, cellPadding: 3 } });
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page); doc.setDrawColor(217, 223, 228); doc.line(15, 190, 282, 190);
    doc.setFontSize(7); doc.setTextColor(...navy);
    doc.text("Internal preparation only | No transfer initiated | Recorded paid comes from posted vault entries less reversals", 15, 197);
    doc.text(`${page} / ${pages}`, 282, 197, { align: "right" });
  }
  return doc;
}
