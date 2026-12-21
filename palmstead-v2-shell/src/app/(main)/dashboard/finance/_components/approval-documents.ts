import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import type { BudgetExpenseLine } from "./finance-budget-source-export.ts";
import { periodTotals, type CheckedMonthlyActual } from "./finance-monthly-actuals.ts";

type ApprovalEvent = {
  event_type: string;
  from_status: string | null;
  to_status: string;
  note: string;
  occurred_at: string;
  actor_name: string;
};

type RequestDocument = {
  id: string;
  requester: string;
  department: string;
  category: string;
  purpose: string;
  amount: number;
  needed_by: string;
  status: string;
  revision: number;
  created_at: string;
  approved_budget_revision: number | null;
  approved_at: string | null;
  events: ApprovalEvent[];
};

type BudgetDocument = {
  id: string;
  department: string;
  category: string;
  fiscal_year: number;
  revision: number;
  amount: number;
  status: string;
  reason: string;
  activated_at: string | null;
  committed: number | null;
  verifiedExpense: number | null;
  expenseIssue?: boolean;
  monthlyPlan: (number | null)[] | null;
};
const pdfBudgetMonths = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const money = (amount: number) =>
  `GHS ${amount.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const ghanaClock = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeStyle: "short",
  hourCycle: "h23",
  timeZone: "Africa/Accra",
});
const stamp = (value: string | null) => {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? ghanaClock.format(date) : "—";
};
const pretty = (value: string) => value.replaceAll("_", " ");

function cover(doc: jsPDF, title: string, reference: string, subtitle: string, showGhanaTime = false) {
  doc.setFillColor(18, 35, 49);
  doc.rect(0, 0, 210, 39, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("PALMSTEAD", 17, 18);
  doc.setFontSize(9);
  doc.text("INTERNAL FINANCE  /  CONTROLLED COPY", 17, 28);
  doc.setTextColor(18, 35, 49);
  doc.setFontSize(17);
  doc.text(title, 17, 53);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(85, 95, 104);
  doc.text(subtitle, 17, 60);
  doc.text(`Reference ${reference}`, 17, 67);
  const now = new Date();
  const generated = showGhanaTime
    ? `${ghanaClock.format(now)} (Ghana time)`
    : now.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });
  doc.text(`Generated ${generated}`, 193, 67, { align: "right" });
  doc.setDrawColor(214, 222, 228);
  doc.line(17, 72, 193, 72);
}

function footer(doc: jsPDF) {
  const pages = doc.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor(214, 222, 228);
    doc.line(17, 279, 193, 279);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(90, 98, 106);
    doc.text("Palmstead · Internal finance record · Not proof of payment", 17, 285);
    doc.text(`${page} / ${pages}`, 193, 285, { align: "right" });
  }
}

function keyValues(doc: jsPDF, rows: [string, string][], y: number) {
  autoTable(doc, {
    startY: y,
    margin: { left: 17, right: 17 },
    theme: "plain",
    body: rows,
    styles: { font: "helvetica", fontSize: 9, cellPadding: 3, textColor: [26, 40, 51] },
    columnStyles: { 0: { cellWidth: 49, fontStyle: "bold", textColor: [84, 96, 105] } },
    didDrawCell: (data) => {
      if (data.section === "body") {
        doc.setDrawColor(228, 234, 238);
        doc.line(
          data.cell.x,
          data.cell.y + data.cell.height,
          data.cell.x + data.cell.width,
          data.cell.y + data.cell.height,
        );
      }
    },
  });
  return (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
}

export function buildFinanceRequestPdf(record: RequestDocument) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  cover(doc, "Staff fund request", record.id.slice(0, 8).toUpperCase(), "Request, review trail and current decision", true);
  let y = keyValues(
    doc,
    [
      ["Requester", record.requester],
      ["Department / route", record.department],
      ["Budget category", record.category],
      ["Requested amount", money(record.amount)],
      ["Needed by", record.needed_by],
      ["Status", pretty(record.status).toUpperCase()],
      ["Request revision", String(record.revision)],
      ["Created (Ghana time)", stamp(record.created_at)],
      ["Finance approval (Ghana time)", stamp(record.approved_at)],
      ["Approved budget revision", record.approved_budget_revision ? String(record.approved_budget_revision) : "—"],
    ],
    79,
  );
  y += 10;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(18, 35, 49);
  doc.text("Purpose and deliverable", 17, y);
  autoTable(doc, {
    startY: y + 2,
    margin: { left: 17, right: 17, bottom: 23 },
    body: [[record.purpose]],
    theme: "plain",
    styles: {
      font: "helvetica",
      fontSize: 9,
      cellPadding: { top: 3, right: 0, bottom: 4, left: 0 },
      overflow: "linebreak",
    },
  });
  y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 9;
  if (y > 237) {
    doc.addPage();
    y = 22;
  }
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("Approval history", 17, y);
  autoTable(doc, {
    startY: y + 5,
    margin: { left: 17, right: 17, bottom: 23 },
    head: [["Ghana time", "Actor", "Action / status", "Decision note"]],
    body: [...record.events]
      .reverse()
      .map((event) => [
        stamp(event.occurred_at),
        event.actor_name,
        `${pretty(event.event_type)} / ${pretty(event.to_status)}`,
        event.note || "—",
      ]),
    theme: "striped",
    headStyles: { fillColor: [18, 35, 49], fontSize: 8 },
    styles: { font: "helvetica", fontSize: 8, cellPadding: 2.5, overflow: "linebreak" },
    columnStyles: { 0: { cellWidth: 36 }, 1: { cellWidth: 35 }, 2: { cellWidth: 49 } },
  });
  footer(doc);
  return doc;
}

export function buildFinanceBudgetPdf(record: BudgetDocument) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  let expenseText = "Not available to this role";
  if (record.expenseIssue) expenseText = "Posting needs review";
  else if (record.verifiedExpense !== null) expenseText = money(record.verifiedExpense);
  cover(doc, "Department budget", record.id.slice(0, 8).toUpperCase(), "Annual plan and monthly distribution", true);
  let y = keyValues(
    doc,
    [
      ["Department", record.department],
      ["Fiscal year", String(record.fiscal_year)],
      ["Category", record.category],
      ["Plan revision", String(record.revision)],
      ["Status", pretty(record.status).toUpperCase()],
      ["Planned amount", money(record.amount)],
      ["Committed", record.committed === null ? "Not available to this role" : money(record.committed)],
      ["Receipt-backed expense", expenseText],
      [
        "Uncommitted",
        record.committed === null ? "Not available to this role" : money(record.amount - record.committed),
      ],
      ["Activated (Ghana time)", stamp(record.activated_at)],
      ["Revision reason", record.reason],
    ],
    79,
  );
  y += 9;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.setTextColor(18, 35, 49);
  if (y > 248) {
    doc.addPage();
    y = 23;
  }
  doc.text("Monthly distribution", 17, y);
  const monthly = record.monthlyPlan;
  if (monthly?.length === 12 && monthly.every((value) => value !== null && Number.isFinite(value))) {
    autoTable(doc, {
      startY: y + 4,
      margin: { left: 17, right: 17, bottom: 23 },
      head: [["Month", "Plan", "Month", "Plan"]],
      body: pdfBudgetMonths
        .slice(0, 6)
        .map((month, index) => [
          month,
          money(monthly[index] ?? 0),
          pdfBudgetMonths[index + 6],
          money(monthly[index + 6] ?? 0),
        ]),
      theme: "striped",
      headStyles: { fillColor: [18, 35, 49], fontSize: 8 },
      styles: { font: "helvetica", fontSize: 8, cellPadding: 2.5 },
    });
    y = (doc as jsPDF & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;
  } else {
    y += 7;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9);
    doc.text("No authorized monthly distribution is available for this revision.", 17, y);
    y += 9;
  }
  if (y > 250) {
    doc.addPage();
    y = 23;
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(85, 95, 104);
  doc.text(
    "Receipt-backed expense is reviewed staff spending dated in this fiscal year. It may settle a commitment and is not subtracted again from Uncommitted. Vendor, transport and payroll spending are excluded.",
    17,
    y,
    { maxWidth: 175 },
  );
  footer(doc);
  return doc;
}

export function buildFinanceBudgetVariancePdf(report: {
  period: string;
  monthStart: number;
  monthEnd: number;
  year: string;
  department: string;
  category: string;
  rows: {
    department: string;
    category: string;
    fiscalYear: number;
    revision: number;
    months: CheckedMonthlyActual[];
  }[];
}) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  cover(
    doc,
    "Budget variance",
    report.year === "all" ? "ALL YEARS" : report.year,
    `${pdfBudgetMonths[report.monthStart - 1]}–${pdfBudgetMonths[report.monthEnd - 1]} · ${report.department} · ${report.category}`,
  );
  const summary = report.rows.map((row) => ({ ...row, totals: periodTotals(row.months) }));
  const complete = summary.every((row) => row.totals.plan !== null && row.totals.actual !== null);
  const totalPlan = complete ? summary.reduce((sum, row) => sum + (row.totals.plan ?? 0), 0) : null;
  const totalActual = complete ? summary.reduce((sum, row) => sum + (row.totals.actual ?? 0), 0) : null;
  let y =
    keyValues(
      doc,
      [
        [
          "Coverage",
          `${pdfBudgetMonths[report.monthStart - 1]}–${pdfBudgetMonths[report.monthEnd - 1]}, ${report.year}`,
        ],
        ["Department", report.department],
        ["Category", report.category],
        ["Active budget revisions", String(report.rows.length)],
        ["Period plan", totalPlan === null ? "Needs posting review" : money(totalPlan)],
        ["Posted expense", totalActual === null ? "Needs posting review" : money(totalActual)],
        [
          "Plan less expense",
          totalPlan === null || totalActual === null ? "Needs posting review" : money(totalPlan - totalActual),
        ],
      ],
      79,
    ) + 7;
  doc.setFontSize(8);
  doc.setTextColor(85, 95, 104);
  doc.text(
    "Actual: staff receipts and approved vendor bills matched to active budgets. Invoice/expense date sets the month.",
    17,
    y,
    { maxWidth: 176 },
  );
  doc.text(
    "Vendor payments are settlements. Transport, payroll and bills without an active budget match are excluded.",
    17,
    y + 9,
    { maxWidth: 176 },
  );
  y += 20;
  if (totalPlan !== null && totalActual !== null) {
    const maximum = Math.max(totalPlan, totalActual, 1);
    doc.setFont("helvetica", "bold");
    doc.text("Period comparison", 17, y);
    y += 5;
    doc.setFont("helvetica", "normal");
    doc.text("Plan", 17, y + 3);
    doc.setFillColor(8, 112, 170);
    doc.rect(39, y, (142 * totalPlan) / maximum, 4, "F");
    doc.text("Actual", 17, y + 10);
    doc.setFillColor(201, 113, 19);
    doc.rect(39, y + 7, (142 * totalActual) / maximum, 4, "F");
    y += 18;
  }
  autoTable(doc, {
    startY: y,
    margin: { left: 17, right: 17, bottom: 23 },
    head: [["Department / category", "Year", "Plan", "Staff", "Vendor", "Actual", "Variance"]],
    body: summary.map((row) => [
      `${row.department} / ${row.category} (v${row.revision})`,
      String(row.fiscalYear),
      row.totals.plan === null ? "Review" : money(row.totals.plan),
      row.totals.staff === null ? "Review" : money(row.totals.staff),
      row.totals.vendor === null ? "Review" : money(row.totals.vendor),
      row.totals.actual === null ? "Review" : money(row.totals.actual),
      row.totals.variance === null ? "Review" : money(row.totals.variance),
    ]),
    theme: "striped",
    headStyles: { fillColor: [18, 35, 49], fontSize: 7 },
    styles: { font: "helvetica", fontSize: 7, cellPadding: 2, overflow: "linebreak" },
    columnStyles: { 0: { cellWidth: 42 } },
  });
  for (const row of report.rows) {
    doc.addPage();
    cover(
      doc,
      `${row.department} · ${row.category}`,
      `${row.fiscalYear} / v${row.revision}`,
      "Monthly plan and posted expense",
    );
    autoTable(doc, {
      startY: 79,
      margin: { left: 17, right: 17, bottom: 23 },
      head: [["Month", "Plan", "Staff", "Vendor", "Actual", "Variance", "Review"]],
      body: row.months.map((month) => {
        const totals = periodTotals([month]);
        return [
          pdfBudgetMonths[month.month_number - 1],
          totals.plan === null ? "Review" : money(totals.plan),
          totals.staff === null ? "Review" : money(totals.staff),
          totals.vendor === null ? "Review" : money(totals.vendor),
          totals.actual === null ? "Review" : money(totals.actual),
          totals.variance === null ? "Review" : money(totals.variance),
          month.unreconciled_staff_count || month.unreconciled_vendor_count
            ? `${month.unreconciled_staff_count} staff, ${month.unreconciled_vendor_count} vendor`
            : "—",
        ];
      }),
      theme: "striped",
      headStyles: { fillColor: [18, 35, 49], fontSize: 7 },
      styles: { font: "helvetica", fontSize: 7, cellPadding: 2, overflow: "linebreak" },
    });
  }
  footer(doc);
  return doc;
}

export function buildFinanceBudgetSourcePdf(report: {
  budgetId: string;
  label: string;
  year: number;
  fromMonth: number;
  toMonth: number;
  sourceKind: "all" | "staff" | "vendor";
  rows: BudgetExpenseLine[];
}) {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const scope = `${pdfBudgetMonths[report.fromMonth - 1]}–${pdfBudgetMonths[report.toMonth - 1]} ${report.year}`;
  cover(doc, "Budget expense sources", report.budgetId, `${report.label} · ${scope}`, true);
  const verified = report.rows.filter((row) => row.reconciled);
  const withheld = report.rows.filter((row) => !row.reconciled);
  const total = (rows: BudgetExpenseLine[]) => rows.reduce((sum, row) => sum + Number(row.amount), 0);
  let y = keyValues(doc, [
    ["Source filter", report.sourceKind === "all" ? "Staff receipts and vendor bills" : report.sourceKind === "staff" ? "Staff receipts" : "Vendor bills"],
    ["Documents", String(report.rows.length)],
    ["Verified posted", `${verified.length} · ${money(total(verified))}`],
    ["Withheld for review", `${withheld.length} · ${money(total(withheld))}`],
  ], 79) + 7;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(85, 95, 104);
  doc.text(
    "Staff receipts and approved vendor bills matched to the active budget. Vendor settlements are not counted again. A posting marked for review is withheld from the verified total. This register is not proof of payment.",
    17,
    y,
    { maxWidth: 176 },
  );
  y += 19;
  autoTable(doc, {
    startY: y,
    margin: { left: 17, right: 17, bottom: 23 },
    head: [["Expense date", "Source / ID", "Merchant / vendor", "Reference", "GHS", "Posting"]],
    body: report.rows.length ? report.rows.map((row) => [
      row.expense_date,
      `${row.source_kind === "staff" ? "Staff receipt" : "Vendor bill"}\n${row.source_id}`,
      row.source_label || "—",
      row.source_reference || "—",
      money(Number(row.amount)),
      row.reconciled ? "Verified" : "Needs review",
    ]) : [["No source documents in this period", "", "", "", "", ""]],
    theme: "striped",
    rowPageBreak: "avoid",
    headStyles: { fillColor: [18, 35, 49], fontSize: 7 },
    styles: { font: "helvetica", fontSize: 7, cellPadding: 2, overflow: "linebreak" },
    columnStyles: { 1: { cellWidth: 43 }, 2: { cellWidth: 32 }, 3: { cellWidth: 30 }, 4: { halign: "right" } },
  });
  footer(doc);
  return doc;
}

