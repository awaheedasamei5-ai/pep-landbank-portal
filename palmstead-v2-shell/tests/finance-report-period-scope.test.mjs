import assert from "node:assert/strict";
import test from "node:test";
import { registerHooks } from "node:module";
import { writeFileSync } from "node:fs";
const resolution = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) return next(new URL("../src/" + specifier.slice(2) + ".ts", import.meta.url).href, context);
    try { return next(specifier, context); } catch (error) {
      if (error.code === "ERR_MODULE_NOT_FOUND" && specifier.startsWith(".") && context.parentURL?.endsWith(".ts")) return next(specifier + ".ts", context);
      throw error;
    }
  },
});
const { presetRange, reportPeriodScope, validReportRange } = await import("../src/app/(main)/dashboard/finance/_components/report-period-scope.ts");
const { buildSummaryReportPdf, buildCommissionReportRangePdf, buildPayrollReportPdf, buildPaymentsReportPdf, buildExpensesReportPdf } = await import("../src/app/(main)/dashboard/finance/_components/reports-pdf.ts");
const day = { start: "2026-12-31", end: "2026-12-31" };
const month = { start: "2026-12-01", end: "2026-12-31" };
const crossing = { start: "2026-12-31", end: "2027-01-01" };

test("scope follows entire touched months, with leap-year and invalid-range controls", () => {
  assert.deepEqual(reportPeriodScope(day), { monthRange: month, dayLabel: "2026-12-31", monthLabel: "2026-12", mixed: true });
  assert.equal(reportPeriodScope(month).mixed, false);
  assert.deepEqual(reportPeriodScope(crossing), { monthRange: { start: "2026-12-01", end: "2027-01-31" }, dayLabel: "2026-12-31 to 2027-01-01", monthLabel: "2026-12 to 2027-01", mixed: true });
  assert.equal(reportPeriodScope({ start: "2028-02-01", end: "2028-02-29" }).mixed, false);
  for (const range of [{ start: "", end: day.end }, { start: "2026-02-30", end: day.end }, { start: "10000-01-01", end: "10000-01-31" }, { start: "2027-01-02", end: "2027-01-01" }]) assert.equal(validReportRange(range), false);
});

test("Ghana quick periods change at Ghana midnight, regardless of device timezone", () => {
  const before = new Date("2026-12-31T23:59:59Z"), after = new Date("2027-01-01T00:05:00Z");
  assert.deepEqual(presetRange("this-month", before), month);
  assert.deepEqual(presetRange("last-month", before), { start: "2026-11-01", end: "2026-11-30" });
  assert.deepEqual(presetRange("last-month", after), month);
  assert.deepEqual(presetRange("this-month", after), { start: "2027-01-01", end: "2027-01-31" });
  assert.deepEqual(presetRange("this-quarter", after), { start: "2027-01-01", end: "2027-03-31" });
  assert.deepEqual(presetRange("this-year", after), { start: "2027-01-01", end: "2027-12-31" });
});
const payments = [
  {leadName:"Fictional buyer", agentKey:"fixture", amount:1000, status:"approved", paymentDate:"2026-12-31", paymentMethod:"Cash"},
  {leadName:"Fictional buyer", agentKey:"fixture", amount:500, status:"pending", paymentDate:"2026-12-31", paymentMethod:"Cash"},
];
const expenses = [{category:"Fictional travel", amount:50, status:"approved", expenseDate:"2026-12-31", paymentMethod:"Cash", loggedByName:"Fixture"}];
const commission = [
  {agentKey:"fixture", agentName:"Fictional staff", month:"2026-12", personal:120, poolShare:0, total:120},
  {agentKey:"fixture", agentName:"Fictional staff", month:"2027-01", personal:80, poolShare:0, total:80},
];
const payroll = [
  {staffKey:"fixture", staffName:"Fictional staff", period:"2026-12", net:400, status:"signed_off"},
  {staffKey:"fixture", staffName:"Fictional staff", period:"2027-01", net:380, status:"draft"},
];
const meta = ["Fictional company", "Fixture", null];
test("actual summary PDFs disclose scope without changing amounts or payroll statuses", async () => {
  for (const [range, name, comm, pay, net] of [[day,"one-day",120,400,430],[month,"full-month",120,400,430],[crossing,"cross-year",200,780,-30]]) {
    const scope = reportPeriodScope(range);
    const c = commission.filter(r => r.month >= range.start.slice(0,7) && r.month <= range.end.slice(0,7));
    const p = payroll.filter(r => r.period >= range.start.slice(0,7) && r.period <= range.end.slice(0,7));
    const doc = await buildSummaryReportPdf(range,payments,expenses,c,p,...meta);
    const content = doc.output();
    assert.ok(content.includes("Payments and expenses: " + scope.dayLabel));
    assert.ok(content.includes("Commission and payroll: full months " + scope.monthLabel + " \\(all payroll run statuses\\)"));
    assert.equal(content.includes("not a day-only net"), scope.mixed);
    assert.match(content, new RegExp("TOTAL COMMISSION"));
    for (const amount of [comm,pay,net]) assert.ok(content.includes("GHS " + amount.toFixed(2)), content);
    assert.ok(content.includes("NET AFTER REPORTED AMOUNTS"));
    if (process.env.PALMSTEAD_REPORT_SCOPE_FIXTURE_PDFS) writeFileSync(process.env.PALMSTEAD_REPORT_SCOPE_FIXTURE_PDFS + "/" + name + ".pdf", Buffer.from(doc.output("arraybuffer")));
  }
});
test("monthly PDFs show complete month range, transaction PDFs keep exact days", async () => {
  const opts = [[buildCommissionReportRangePdf,commission,"01/12/2026","31/01/2027"],[buildPayrollReportPdf,payroll,"01/12/2026","31/01/2027"],[buildPaymentsReportPdf,payments,"31/12/2026","01/01/2027"],[buildExpensesReportPdf,expenses,"31/12/2026","01/01/2027"]];
  for (const [build,rows,from,to] of opts) {
    const content=(await build(crossing,rows,...meta)).output();
    assert.ok(content.includes(from));
    assert.ok(content.includes(to));
  }
});
test.after(()=>resolution.deregister());
