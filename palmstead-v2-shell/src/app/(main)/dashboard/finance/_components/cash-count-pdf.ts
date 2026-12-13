import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

export type CashCountDetail = {
  id: string; vault_id: string; vault_name: string; vault_code: string;
  custodian: string; counted_at: string; counter: string;
  denominations: { kind: "note" | "coin"; denomination_pesewas: number; quantity: number }[];
  counted_total: number; book_balance: number; variance: number;
  note: string; status: "submitted" | "signed" | "voided";
  reviewed_at: string | null; reviewer: string | null; review_reason: string | null;
  events: { action: string; actor: string; at: string; reason: string }[];
};

const navy: [number, number, number] = [23, 37, 53];
const slate: [number, number, number] = [92, 105, 118];
const pale: [number, number, number] = [246, 248, 250];
const accent: [number, number, number] = [188, 106, 48];
const money = (value: number) => `GHS ${Number(value).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (value: string | null) => value ? new Date(value).toLocaleString("en-GB", {
  timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short",
}) : "—";
const lastY = (pdf: jsPDF) => (pdf as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
function heading(pdf: jsPDF, title: string, y: number) {
  if (y > 255) { pdf.addPage(); y = 24; }
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(11); pdf.setTextColor(...navy);
  pdf.text(title, 17, y); pdf.setDrawColor(216, 224, 231); pdf.line(17, y + 3, 193, y + 3);
  return y + 9;
}
function paragraph(pdf: jsPDF, text: string, y: number) {
  const lines = pdf.splitTextToSize(text || "None recorded.", 174) as string[];
  if (y + lines.length * 4 > 269) { pdf.addPage(); y = 25; }
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.setTextColor(...navy);
  pdf.text(lines, 18, y); return y + lines.length * 4 + 8;
}
export function buildCashCountPdf(count: CashCountDetail) {
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  pdf.setFillColor(...navy); pdf.rect(0, 0, 210, 53, "F");
  pdf.setFillColor(...accent); pdf.rect(0, 0, 4, 53, "F");
  pdf.setTextColor(255, 255, 255); pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8); pdf.text("PALMSTEAD  /  INTERNAL FINANCE CONTROL", 17, 17);
  pdf.setFontSize(20); pdf.text("Physical cash count", 17, 31);
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(9);
  pdf.text(`${count.vault_name} · ${count.vault_code}`, 17, 43);
  const status = count.status === "signed" ? "SIGNED" : count.status === "voided" ? "VOIDED" : "AWAITING REVIEW";
  pdf.setFillColor(...(count.status === "signed" ? [42, 117, 85] as [number, number, number] : accent));
  pdf.roundedRect(142, 15, 51, 12, 2, 2, "F");
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(7); pdf.text(status, 167.5, 22.6, { align: "center" });
  pdf.setTextColor(...slate); pdf.setFont("helvetica", "normal"); pdf.setFontSize(8);
  pdf.text(`Counted ${when(count.counted_at)} GMT`, 17, 62);
  pdf.text(`Generated ${when(new Date().toISOString())} GMT`, 193, 62, { align: "right" });
  const info = [
    ["Vault custodian", count.custodian], ["Counted by", count.counter],
    ["Review status", status], ["Reviewed by", count.reviewer || "Pending"],
  ];
  autoTable(pdf, {
    startY: 69, margin: { left: 17, right: 17, bottom: 21 }, body: info,
    theme: "plain", styles: { font: "helvetica", fontSize: 8, textColor: navy, cellPadding: 2 },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 42 } },
  });
  let y = heading(pdf, "Counted denominations", lastY(pdf) + 11);
  autoTable(pdf, {
    startY: y, margin: { left: 17, right: 17, top: 23, bottom: 22 },
    head: [["Type", "Face value", "Quantity", "Subtotal"]],
    body: count.denominations.length ? count.denominations.map((line) => [
      line.kind === "note" ? "Banknote" : "Coin", money(line.denomination_pesewas / 100),
      Number(line.quantity).toLocaleString("en-GH"), money(line.denomination_pesewas * line.quantity / 100),
    ]) : [["No notes or coins counted", "—", "0", money(0)]],
    theme: "striped", showHead: "everyPage",
    headStyles: { fillColor: navy, textColor: [255, 255, 255], fontSize: 8 },
    alternateRowStyles: { fillColor: pale },
    styles: { font: "helvetica", fontSize: 8, textColor: navy, cellPadding: 3 },
  });
  y = heading(pdf, "Balance and difference", lastY(pdf) + 12);
  autoTable(pdf, {
    startY: y, margin: { left: 17, right: 17, bottom: 22 },
    body: [["Physical cash", money(count.counted_total)],
      ["Book balance at count", money(count.book_balance)],
      ["Difference (cash less book)", money(count.variance)]],
    theme: "grid", styles: { font: "helvetica", fontSize: 9, textColor: navy, cellPadding: 4 },
    columnStyles: { 0: { fontStyle: "bold" }, 1: { halign: "right" } },
  });
  y = heading(pdf, "Counter explanation", lastY(pdf) + 12);
  y = paragraph(pdf, count.note, y);
  y = heading(pdf, "Independent review", y);
  y = paragraph(pdf, count.reviewed_at
    ? `${count.reviewer} · ${when(count.reviewed_at)} GMT · ${count.status.toUpperCase()}\n${count.review_reason || "No review note recorded."}`
    : "Pending independent review. This count has not been signed.", y);
  y = heading(pdf, "Audit trail", y);
  autoTable(pdf, {
    startY: y, margin: { left: 17, right: 17, top: 23, bottom: 22 },
    head: [["Time (GMT)", "Action", "Person", "Reason"]],
    body: count.events.map((e) => [when(e.at), e.action, e.actor, e.reason || "—"]),
    theme: "striped", showHead: "everyPage",
    headStyles: { fillColor: navy, textColor: [255, 255, 255], fontSize: 7.5 },
    alternateRowStyles: { fillColor: pale },
    styles: { font: "helvetica", fontSize: 7.5, textColor: navy, cellPadding: 3, overflow: "linebreak" },
  });
  const totalPages = pdf.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    pdf.setPage(i); pdf.setDrawColor(216, 224, 231); pdf.line(17, 279, 193, 279);
    pdf.setTextColor(...slate); pdf.setFontSize(7);
    pdf.text(`Cash count ${count.id} · Evidence only; no book adjustment`, 17, 285);
    pdf.text(`${i} / ${totalPages}`, 193, 285, { align: "right" });
  }
  return pdf;
}

