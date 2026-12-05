import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

export type TransportPdfRow = {
  profileId?: string;
  name: string;
  targetPesewas: number | null;
  weeklyPesewas: number[];
  paidWeeklyPesewas?: number[];
  exception?: string | null;
};
export type TransportPdfEvent = { at: string; actor: string; action: string; note: string };
export type TransportPdfInput = {
  month: string;
  dates: string[];
  rows: TransportPdfRow[];
  status: "planning" | "draft" | "submitted" | "approved" | "rejected";
  reference?: string | null;
  generatedBy: string;
  scope: "management" | "staff";
  events?: TransportPdfEvent[];
  comparison?: { month: string; totalPesewas: number; configured: number; roster: number };
};

const navy: [number, number, number] = [20, 36, 54];
const orange: [number, number, number] = [219, 80, 46];
const muted: [number, number, number] = [94, 105, 117];
const money = (pesewas: number) => `GHS ${(pesewas / 100).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const stamp = (value: string) => new Date(value).toLocaleString("en-GB", { timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short" });

export function buildTransportPdf(input: TransportPdfInput): jsPDF {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month) || ![4, 5].includes(input.dates.length))
    throw new Error("Choose a valid transport month.");
  if (input.rows.some((row) => row.weeklyPesewas.length !== input.dates.length))
    throw new Error("The transport report has incomplete weekly data.");
  if (input.rows.some((row) => row.paidWeeklyPesewas && row.paidWeeklyPesewas.length !== input.dates.length))
    throw new Error("The transport report has incomplete payment data.");
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = 297;
  const title = input.scope === "staff" ? "PERSONAL TRANSPORT SCHEDULE" : "TRANSPORTATION CONTROL REPORT";
  const monthLabel = new Date(`${input.month}-01T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const total = input.rows.reduce((sum, row) => sum + (row.targetPesewas ?? 0), 0);
  const weeklyTotals = input.dates.map((_, index) => input.rows.reduce((sum, row) => sum + (row.weeklyPesewas[index] ?? 0), 0));
  const covered = input.rows.filter((row) => row.targetPesewas !== null && !row.exception).length;
  const complete = covered === input.rows.length && input.rows.length > 0;
  const generated = stamp(new Date().toISOString());

  doc.setFillColor(...navy); doc.rect(0, 0, pageWidth, 34, "F");
  doc.setFillColor(...orange); doc.rect(0, 0, 3, 34, "F");
  doc.setTextColor(255, 255, 255); doc.setFont("helvetica", "bold"); doc.setFontSize(15);
  doc.text("PALMSTEAD", 15, 15);
  doc.setFontSize(8); doc.text("TRULANDER JSF LIMITED  /  INTERNAL FINANCE", 15, 23);
  doc.setFontSize(13); doc.text(title, 282, 15, { align: "right" });
  doc.setFontSize(9); doc.text(monthLabel.toUpperCase(), 282, 23, { align: "right" });

  doc.setTextColor(...navy); doc.setFontSize(9); doc.setFont("helvetica", "bold");
  doc.text(`STATUS  ${input.status.toUpperCase()}`, 15, 45);
  doc.text(`SCOPE  ${input.scope === "staff" ? "NAMED STAFF ONLY" : "COMPANY ROSTER"}`, 91, 45);
  doc.text(`REFERENCE  ${input.reference?.slice(0, 8).toUpperCase() ?? (input.scope === "staff" ? "PERSONAL COPY" : "UNSAVED PREVIEW")}`, 185, 45);
  doc.setFont("helvetica", "normal"); doc.setTextColor(...muted); doc.setFontSize(8);
  doc.text(`Generated ${generated} (Ghana time)  |  By ${input.generatedBy}`, 15, 52);
  doc.text("SCHEDULE ONLY - NOT PROOF OF PAYMENT", 282, 52, { align: "right" });

  const metrics: Array<[string, string]> = [
    ["STAFF", String(input.rows.length)],
    ["TARGETS READY", `${covered} / ${input.rows.length}`],
    ["MONTHLY TOTAL", money(total)],
    ["RECONCILIATION", complete ? money(weeklyTotals.reduce((sum, value) => sum + value, 0) - total) : "Incomplete"],
  ];
  metrics.forEach(([label, value], index) => {
    const x = 15 + index * 69;
    doc.setFillColor(246, 248, 249); doc.roundedRect(x, 58, 64, 21, 2, 2, "F");
    doc.setTextColor(...muted); doc.setFontSize(7); doc.setFont("helvetica", "bold"); doc.text(label, x + 5, 65);
    doc.setTextColor(...navy); doc.setFontSize(11); doc.text(value, x + 5, 73);
  });
  if (input.comparison) {
    doc.setFont("helvetica", "normal"); doc.setTextColor(...muted); doc.setFontSize(7.5);
    doc.text(`Prior month ${input.comparison.month}: ${money(input.comparison.totalPesewas)} across ${input.comparison.configured}/${input.comparison.roster} current staff  |  Target change: ${money(total - input.comparison.totalPesewas)}`, 15, 84);
  }

  doc.setFontSize(9); doc.setFont("helvetica", "bold"); doc.text("WEEKLY DISTRIBUTION", 15, 89);
  const max = Math.max(1, ...weeklyTotals);
  input.dates.forEach((date, index) => {
    const x = 15 + index * (input.dates.length === 5 ? 55 : 69);
    const width = input.dates.length === 5 ? 48 : 60;
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...muted);
    doc.text(date, x, 96);
    doc.setFont("helvetica", "bold"); doc.setTextColor(...navy); doc.text(money(weeklyTotals[index]), x, 102);
    doc.setFillColor(232, 236, 239); doc.roundedRect(x, 106, width, 3, 1, 1, "F");
    if (weeklyTotals[index] > 0) { doc.setFillColor(...orange); doc.roundedRect(x, 106, width * weeklyTotals[index] / max, 3, 1, 1, "F"); }
  });

  autoTable(doc, {
    startY: 117, margin: { left: 15, right: 15, bottom: 23 },
    head: [["STAFF / PAYEE", "MONTHLY TARGET", ...input.dates.map((date) => date.slice(5)), "STATUS"]],
    body: input.rows.map((row) => [row.name, row.targetPesewas === null ? "Not set" : money(row.targetPesewas),
      ...row.weeklyPesewas.map((value) => row.targetPesewas === null || row.exception ? "-" : money(value)),
      row.exception ? "Needs review" : row.targetPesewas === null ? "Unset" : input.status === "approved" ? "Issued" : "Planned"]),
    theme: "grid",
    rowPageBreak: "avoid",
    headStyles: { fillColor: navy, textColor: [255, 255, 255], fontSize: 7 },
    styles: { font: "helvetica", fontSize: 7.5, textColor: navy, cellPadding: 2.4, overflow: "linebreak" },
    alternateRowStyles: { fillColor: [247, 249, 250] },
    columnStyles: { 0: { cellWidth: 49 }, 1: { cellWidth: 37 } },
  });

  const tableEnd = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  if (input.events?.length) {
    if (tableEnd > 155) doc.addPage();
    const y = tableEnd > 155 ? 21 : tableEnd + 10;
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...navy); doc.text("REVIEW AND APPROVAL HISTORY", 15, y);
    autoTable(doc, {
      startY: y + 4, margin: { left: 15, right: 15, bottom: 23 },
      head: [["GHANA TIME", "REVIEWER", "DECISION", "NOTE"]],
      body: input.events.map((event) => [stamp(event.at), event.actor, event.action.toUpperCase(), event.note || "-"]),
      theme: "striped", headStyles: { fillColor: navy, fontSize: 7 }, styles: { fontSize: 7.5, cellPadding: 2.4 },
      columnStyles: { 0: { cellWidth: 48 }, 1: { cellWidth: 50 }, 2: { cellWidth: 37 } },
    });
  }
  if (!complete) {
    doc.addPage(); doc.setTextColor(...navy); doc.setFont("helvetica", "bold"); doc.setFontSize(12);
    doc.text("EXCEPTIONS AND INCOMPLETE TARGETS", 15, 24);
    autoTable(doc, { startY: 31, margin: { left: 15, right: 15, bottom: 23 },
      head: [["STAFF", "ISSUE"]], body: input.rows.filter((row) => row.targetPesewas === null || row.exception)
        .map((row) => [row.name, row.exception || "No monthly transport target set"]),
      theme: "striped", headStyles: { fillColor: navy }, styles: { fontSize: 8, cellPadding: 3 } });
  }
  if (input.status === "approved" && input.rows.every((row) => row.paidWeeklyPesewas)) {
    doc.addPage();
    doc.setTextColor(...navy); doc.setFont("helvetica", "bold"); doc.setFontSize(13);
    doc.text("SCHEDULE AND RECORDED PAYMENT", 15, 23);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...muted);
    doc.text("Recorded paid reflects posted vault entries less reversals at generation time. Verify each proof before relying on a payment.", 15, 30);
    const paid = input.rows.reduce((sum, row) => sum + (row.paidWeeklyPesewas ?? []).reduce((a, b) => a + b, 0), 0);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...navy);
    doc.text(`APPROVED  ${money(total)}`, 15, 41);
    doc.text(`RECORDED PAID  ${money(paid)}`, 105, 41);
    doc.text(`OUTSTANDING  ${money(total - paid)}`, 205, 41);
    autoTable(doc, {
      startY: 48, margin: { left: 15, right: 15, bottom: 23 },
      head: [["STAFF / PAYEE", "APPROVED", "RECORDED PAID", "OUTSTANDING", "WEEKS PAID / TOTAL"]],
      body: input.rows.map((row) => {
        const scheduled = row.weeklyPesewas.reduce((a, b) => a + b, 0);
        const settled = (row.paidWeeklyPesewas ?? []).reduce((a, b) => a + b, 0);
        const fullyPaid = row.weeklyPesewas.filter((amount, index) => amount > 0 && (row.paidWeeklyPesewas?.[index] ?? 0) >= amount).length;
        return [row.name, money(scheduled), money(settled), money(scheduled - settled), `${fullyPaid} / ${row.weeklyPesewas.length}`];
      }),
      theme: "grid", headStyles: { fillColor: navy, textColor: [255, 255, 255], fontSize: 8 },
      styles: { fontSize: 8, cellPadding: 3, textColor: navy }, alternateRowStyles: { fillColor: [247, 249, 250] },
    });
    const detailY = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 10;
    if (input.scope === "staff" && detailY < 150) {
      doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.text("WEEKLY RECONCILIATION", 15, detailY);
      autoTable(doc, { startY: detailY + 4, margin: { left: 15, right: 15, bottom: 23 },
        head: [["PAYOUT FRIDAY", "APPROVED", "RECORDED PAID", "OUTSTANDING"]],
        body: input.dates.map((date, index) => {
          const scheduled = input.rows[0].weeklyPesewas[index];
          const settled = input.rows[0].paidWeeklyPesewas?.[index] ?? 0;
          return [date, money(scheduled), money(settled), money(scheduled - settled)];
        }),
        theme: "striped", headStyles: { fillColor: navy, fontSize: 8 }, styles: { fontSize: 8, cellPadding: 3 },
      });
    }
  }
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page); doc.setDrawColor(217, 223, 228); doc.line(15, 191, 282, 191);
    doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...muted);
    doc.text(input.status === "approved" && input.rows.every((row) => row.paidWeeklyPesewas)
      ? "Trulander JSF Limited  |  Internal transport reconciliation  |  Not a bank receipt"
      : "Trulander JSF Limited  |  Internal transport schedule  |  No vault posting or payment confirmation", 15, 197);
    doc.text(`${page} / ${pages}`, 282, 197, { align: "right" });
  }
  return doc;
}

