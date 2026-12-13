import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { CashCountDetail } from "./cash-count-pdf";

export type CashVarianceDetail = {
  id: string; status: "open" | "closed"; opened_at: string;
  original_counter_id: string;
  closed_at: string | null; closer: string | null; resolution_reason: string | null;
  original: CashCountDetail; followup: CashCountDetail | null;
  events: { action: string; at: string; actor: string; note: string }[];
};

const ink: [number, number, number] = [23, 37, 53];
const slate: [number, number, number] = [92, 105, 118];
const muted: [number, number, number] = [246, 248, 250];
const accent: [number, number, number] = [188, 106, 48];
const money = (value: number) => `GHS ${Number(value).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (value: string | null) => value ? new Date(value).toLocaleString("en-GB", {
  timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short",
}) : "—";
const lastY = (pdf: jsPDF) => (pdf as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
function heading(pdf: jsPDF, title: string, y: number) {
  if (y > 257) { pdf.addPage(); y = 24; }
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(11); pdf.setTextColor(...ink); pdf.text(title, 17, y);
  pdf.setDrawColor(216, 224, 231); pdf.line(17, y + 3, 193, y + 3); return y + 9;
}
function prose(pdf: jsPDF, content: string, y: number) {
  const lines = pdf.splitTextToSize(content || "None recorded.", 174) as string[];
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.setTextColor(...ink);
  for (const line of lines) {
    if (y > 265) { pdf.addPage(); y = 24; }
    pdf.text(line, 18, y); y += 4;
  }
  return y + 9;
}
export function buildCashVariancePdf(report: CashVarianceDetail) {
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const original = report.original;
  pdf.setFillColor(...ink); pdf.rect(0, 0, 210, 53, "F");
  pdf.setFillColor(...accent); pdf.rect(0, 0, 4, 53, "F");
  pdf.setTextColor(255, 255, 255); pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8); pdf.text("PALMSTEAD  /  INTERNAL FINANCE CONTROL", 17, 17);
  pdf.setFontSize(19); pdf.text("Cash difference investigation", 17, 31);
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(9);
  pdf.text(`${original.vault_name} · ${original.vault_code}`, 17, 43);
  pdf.setFillColor(...(report.status === "closed" ? [42, 117, 85] as [number, number, number] : accent));
  pdf.roundedRect(145, 15, 48, 12, 2, 2, "F");
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(7);
  pdf.text(report.status === "closed" ? "CLOSED" : "OPEN", 169, 22.6, { align: "center" });
  pdf.setTextColor(...slate); pdf.setFont("helvetica", "normal"); pdf.setFontSize(8);
  pdf.text(`Opened ${when(report.opened_at)} GMT`, 17, 62);
  pdf.text(`Generated ${when(new Date().toISOString())} GMT`, 193, 62, { align: "right" });
  let y = heading(pdf, "Original signed count", 72);
  autoTable(pdf, {
    startY: y, margin: { left: 17, right: 17, bottom: 22 },
    body: [
      ["Counted at", `${when(original.counted_at)} GMT`], ["Counter / custodian", `${original.counter} / ${original.custodian}`],
      ["Counted cash", money(original.counted_total)], ["Book balance", money(original.book_balance)],
      ["Difference (cash less book)", money(original.variance)], ["Signed by", `${original.reviewer ?? "—"} · ${when(original.reviewed_at)} GMT`],
    ],
    theme: "grid", styles: { font: "helvetica", fontSize: 8, textColor: ink, cellPadding: 3 },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 55 } },
  });
  y = heading(pdf, "Original evidence", lastY(pdf) + 12);
  y = prose(pdf, `Counter: ${original.note || "None recorded."}\nReviewer: ${original.review_reason || "None recorded."}`, y);
  y = heading(pdf, "Denomination evidence", y);
  autoTable(pdf, {
    startY: y, margin: { left: 17, right: 17, top: 23, bottom: 22 },
    head: [["Type", "Face value", "Quantity", "Subtotal"]],
    body: original.denominations.length ? original.denominations.map((line) => [
      line.kind === "note" ? "Banknote" : "Coin", money(line.denomination_pesewas / 100),
      Number(line.quantity).toLocaleString("en-GH"), money(line.denomination_pesewas * line.quantity / 100),
    ]) : [["No notes or coins counted", "—", "0", money(0)]],
    theme: "striped", showHead: "everyPage",
    headStyles: { fillColor: ink, textColor: [255, 255, 255], fontSize: 8 },
    alternateRowStyles: { fillColor: muted },
    styles: { font: "helvetica", fontSize: 8, textColor: ink, cellPadding: 3 },
  });
  y = heading(pdf, "Investigation timeline", lastY(pdf) + 12);
  autoTable(pdf, {
    startY: y, margin: { left: 17, right: 17, top: 23, bottom: 22 },
    head: [["Time (GMT)", "Action", "Person", "Evidence / reason"]],
    body: report.events.map((event) => [when(event.at), event.action, event.actor, event.note]),
    theme: "striped", showHead: "everyPage",
    headStyles: { fillColor: ink, textColor: [255, 255, 255], fontSize: 7.5 },
    alternateRowStyles: { fillColor: muted },
    styles: { font: "helvetica", fontSize: 7.5, textColor: ink, cellPadding: 3, overflow: "linebreak" },
    columnStyles: { 0: { cellWidth: 32 }, 1: { cellWidth: 18 }, 2: { cellWidth: 30 } },
  });
  y = heading(pdf, "Resolution", lastY(pdf) + 12);
  if (report.followup) {
    y = prose(pdf, `Linked balancing count: ${report.followup.id}\nCounted ${when(report.followup.counted_at)} GMT by ${report.followup.counter}; signed by ${report.followup.reviewer ?? "—"}. Physical ${money(report.followup.counted_total)}; book ${money(report.followup.book_balance)}; difference ${money(report.followup.variance)}.\nClosed by ${report.closer ?? "—"} at ${when(report.closed_at)} GMT. ${report.resolution_reason ?? ""}`, y);
  } else {
    y = prose(pdf, "Investigation remains open. A later, independently signed balanced count is required to close this case.", y);
  }
  y = heading(pdf, "Accounting boundary", y);
  prose(pdf, "This report records physical evidence and its investigation. It is not a cash adjustment or proof that the original difference was posted to the ledger.", y);
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i); pdf.setDrawColor(216, 224, 231); pdf.line(17, 279, 193, 279);
    pdf.setTextColor(...slate); pdf.setFontSize(7);
    pdf.text(`Case ${report.id} · Internal finance evidence`, 17, 285);
    pdf.text(`${i} / ${pages}`, 193, 285, { align: "right" });
  }
  return pdf;
}

