import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

export type BankStatementReport = {
  statement: { id: string; period_start: string; period_end: string; opening_balance: number;
    closing_balance: number; source_name: string; source_sha256: string; imported_at: string;
    imported_by: string; importer: string | null };
  vault: { id: string; code: string; name: string; currency: string; account_last4: string | null };
  metrics: { row_count: number; unresolved_count: number; invalid_match_count: number;
    statement_movement: number; book_closing: number; uncleared_count: number; uncleared_net: number;
    adjusted_book: number; difference: number; source_exists: boolean; arithmetic_valid: boolean };
  closed: boolean; snapshot_current: boolean | null;
  lines: { id: string; row_number: number; date: string; description: string; reference: string;
    amount: number; matched_at: string | null; matched_by: string | null;
    book_line_id: string | null; book_reference: string | null; book_date: string | null;
    reversed: boolean; book_lines?: { id: string; date: string; reference: string;
      amount: number; reversed: boolean }[] }[];
  uncleared: { id: string; date: string; reference: string; kind: string; amount: number }[];
  match_events: { row_number: number; action: string; actor: string; at: string;
    reason: string | null; book_reference: string; book_line_id: string }[];
  close_events: { action: string; actor: string; at: string; reason: string | null;
    bank_closing: number | null; book_closing: number | null;
    uncleared_net: number | null; difference: number | null }[];
};

const ink: [number, number, number] = [23, 37, 53];
const slate: [number, number, number] = [92, 105, 118];
const edge: [number, number, number] = [216, 224, 231];
const paper: [number, number, number] = [246, 248, 250];
const accent: [number, number, number] = [188, 106, 48];
const money = (value: number) => `GHS ${Number(value).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (value: string | null) => value ? new Date(value).toLocaleString("en-GB", {
  timeZone: "Africa/Accra", dateStyle: "medium", timeStyle: "short",
}) : "—";
const lastY = (pdf: jsPDF) => (pdf as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

function heading(pdf: jsPDF, title: string, y: number) {
  if (y > 247) { pdf.addPage(); y = 23; }
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(11); pdf.setTextColor(...ink);
  pdf.text(title, 17, y);
  pdf.setDrawColor(...edge); pdf.line(17, y + 3, 193, y + 3);
  return y + 9;
}

function table(pdf: jsPDF, head: string[], body: string[][], y: number, widths?: Record<number, { cellWidth: number }>) {
  autoTable(pdf, {
    startY: y, margin: { left: 17, right: 17, top: 25, bottom: 22 },
    head: [head], body: body.length ? body : [["No records", ...head.slice(1).map(() => "—")]],
    theme: "striped", showHead: "everyPage",
    headStyles: { fillColor: ink, textColor: [255, 255, 255], fontStyle: "bold", fontSize: 7.4, cellPadding: 3 },
    alternateRowStyles: { fillColor: paper },
    styles: { font: "helvetica", fontSize: 7.3, textColor: ink, cellPadding: 3, overflow: "linebreak", valign: "top" },
    columnStyles: widths,
  });
  return lastY(pdf) + 11;
}

function card(pdf: jsPDF, x: number, y: number, label: string, value: string, width = 56) {
  pdf.setFillColor(...paper); pdf.roundedRect(x, y, width, 22, 2, 2, "F");
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(7); pdf.setTextColor(...slate); pdf.text(label, x + 3, y + 6);
  pdf.setFontSize(value.length > 18 ? 9 : 11); pdf.setTextColor(...ink); pdf.text(value, x + 3, y + 16);
}

export function buildBankReconciliationPdf(report: BankStatementReport) {
  const pdf = new jsPDF({ unit: "mm", format: "a4" });
  const { statement: s, vault: v, metrics: m } = report;
  const signed = report.closed && report.snapshot_current;
  const state = signed ? "SIGNED OFF" : report.closed ? "REVIEW REQUIRED" : "DRAFT — NOT SIGNED OFF";

  pdf.setFillColor(...ink); pdf.rect(0, 0, 210, 52, "F");
  pdf.setFillColor(...accent); pdf.rect(0, 0, 4, 52, "F");
  pdf.setTextColor(255, 255, 255); pdf.setFont("helvetica", "bold"); pdf.setFontSize(8);
  pdf.text("PALMSTEAD  /  INTERNAL FINANCE CONTROL", 17, 17);
  pdf.setFontSize(20); pdf.text("Bank reconciliation", 17, 32);
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(9);
  pdf.text(`${v.name}  ·  ${s.period_start} to ${s.period_end}`, 17, 43);
  pdf.setFillColor(...(signed ? [42, 117, 85] as [number, number, number] : accent));
  pdf.roundedRect(142, 15, 51, 12, 2, 2, "F");
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(7); pdf.text(state, 167.5, 22.6, { align: "center" });

  pdf.setTextColor(...slate); pdf.setFont("helvetica", "normal"); pdf.setFontSize(8);
  pdf.text(`Vault ${v.code}${v.account_last4 ? ` · account ending ${v.account_last4}` : ""}`, 17, 61);
  pdf.text(`Generated ${when(new Date().toISOString())} GMT`, 193, 61, { align: "right" });
  card(pdf, 17, 68, "BANK OPENING", money(s.opening_balance));
  card(pdf, 77, 68, "BANK MOVEMENT", money(m.statement_movement));
  card(pdf, 137, 68, "BANK CLOSING", money(s.closing_balance));
  card(pdf, 17, 94, "POSTED BOOK", money(m.book_closing));
  card(pdf, 77, 94, "UNCLEARED NET", money(m.uncleared_net));
  card(pdf, 137, 94, "UNEXPLAINED", money(m.difference));

  pdf.setDrawColor(...edge); pdf.roundedRect(17, 123, 176, 24, 2, 2);
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(8); pdf.setTextColor(...ink);
  pdf.text("Balance bridge", 22, 131);
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(8);
  pdf.text(`${money(m.book_closing)} book  -  ${money(m.uncleared_net)} uncleared  =  ${money(m.adjusted_book)} adjusted book`, 22, 139);
  pdf.text(`Adjusted book  -  ${money(s.closing_balance)} bank closing  =  ${money(m.difference)} difference`, 22, 145);

  let y = heading(pdf, "Evidence and review", 159);
  const lastClose = [...report.close_events].reverse().find((event) => event.action === "closed");
  y = table(pdf, ["Control", "Recorded evidence"], [
    ["Source file", s.source_name], ["Source SHA-256", s.source_sha256],
    ["Source linked", m.source_exists ? "Yes — private archived CSV" : "NO — investigate before sign-off"],
    ["Imported", `${s.importer ?? "Finance user"} · ${when(s.imported_at)}`],
    ["Bank rows", `${m.row_count} total · ${m.unresolved_count} unresolved · ${m.invalid_match_count} invalid or reversed matches`],
    ["Review", report.closed ? `${lastClose?.actor ?? "Finance reviewer"} · ${when(lastClose?.at ?? null)}${report.snapshot_current ? "" : " · snapshot differs from current book"}` : "Not signed off"],
    ...(lastClose?.reason ? [["Review exception", lastClose.reason]] : []),
  ], y, { 0: { cellWidth: 37 } });

  y = heading(pdf, "Bank statement and matched book rows", y);
  y = table(pdf, ["# / date", "Bank reference and description", "Signed bank amount", "Book evidence / match"],
    report.lines.map((line) => [
      `${line.row_number} · ${line.date}`,
      `${line.reference || "No reference"}\n${line.description}`,
      money(line.amount),
      line.book_lines?.length
        ? `${line.book_lines.map((book, index) => `${index + 1}. ${book.reference} | ${book.date} | ${money(book.amount)}${book.reversed ? " | REVERSED - INVALID" : ""}`).join("\n")}\n${line.matched_by ?? "Finance user"} | ${when(line.matched_at)}`
        : line.book_line_id ? `${line.book_reference ?? "Book movement"}\n${line.book_date ?? ""} · ${line.matched_by ?? "Finance user"}\n${when(line.matched_at)}${line.reversed ? "\nREVERSED — INVALID" : ""}` : "UNRESOLVED",
    ]), y, { 0: { cellWidth: 27 }, 2: { cellWidth: 33 }, 3: { cellWidth: 52 } });

  y = heading(pdf, "Uncleared posted book movements", y);
  y = table(pdf, ["Posted", "Book reference", "Movement", "Signed amount"],
    report.uncleared.map((line) => [line.date, line.reference, line.kind.replaceAll("_", " "), money(line.amount)]),
    y, { 0: { cellWidth: 28 }, 2: { cellWidth: 34 }, 3: { cellWidth: 36 } });

  y = heading(pdf, "Match and correction history", y);
  y = table(pdf, ["When", "Bank row", "Action / person", "Book reference / reason"],
    report.match_events.map((event) => [when(event.at), String(event.row_number),
      `${event.action === "matched" ? "Matched" : "Corrected"}\n${event.actor}`,
      `${event.book_reference}${event.reason ? `\n${event.reason}` : ""}`]),
    y, { 0: { cellWidth: 31 }, 1: { cellWidth: 19 }, 2: { cellWidth: 39 } });

  y = heading(pdf, "Sign-off and reopening history", y);
  table(pdf, ["When", "Decision / reviewer", "Reason or Management exception", "Signed difference"],
    report.close_events.map((event) => [when(event.at),
      `${event.action === "closed" ? "Signed off" : "Reopened"}\n${event.actor}`,
      event.reason ?? "—", event.difference === null ? "—" : money(event.difference)]),
    y, { 0: { cellWidth: 31 }, 1: { cellWidth: 38 }, 3: { cellWidth: 33 } });

  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    pdf.setDrawColor(...edge); pdf.line(17, 280, 193, 280);
    pdf.setTextColor(...slate); pdf.setFont("helvetica", "normal"); pdf.setFontSize(7);
    pdf.text("Internal finance evidence · Bank statements do not post cash movements", 17, 286);
    pdf.text(`${state}  ·  ${page} / ${pages}`, 193, 286, { align: "right" });
  }
  return pdf;
}

export function downloadBankReconciliationPdf(report: BankStatementReport) {
  const pdf = buildBankReconciliationPdf(report);
  pdf.save(`Bank reconciliation ${report.vault.code.replace(/[^A-Za-z0-9_-]/g, "_")} ${report.statement.period_end}.pdf`);
}


