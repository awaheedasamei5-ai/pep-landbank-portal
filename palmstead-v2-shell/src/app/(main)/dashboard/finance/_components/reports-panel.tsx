"use client";

import { useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useLogDownload } from "@/webnext/shared/hooks/useLogDownload";
import { saveFreshReport } from "@/webnext/shared/lib/saveFreshSalesReport";

import { presetRange, reportPeriodScope, validReportRange } from "./report-period-scope";
import { useCommissionReportConfig } from "./use-finance-commission";
import { financeReportKeys, type DateRange, useCommissionReport, useExpensesReport, usePaymentsReport, usePayrollReport } from "./use-finance-reports";
import { buildCommissionReportRangePdf, buildExpensesReportPdf, buildPayrollReportPdf, buildPaymentsReportPdf, buildSummaryReportPdf } from "./reports-pdf";

// Real cross-section Report Builder (Part B.10). Section picker + real
// date-range filters, using exact transaction days or entire monthly
// commission/payroll periods. No pre-aggregated or sample data. Built on the same
// pdfReport.ts toolkit every other report PDF in this app already uses.
type Section = "summary" | "payments" | "expenses" | "commission" | "payroll";

function money(n: number): string {
  return `GHS ${n.toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function ReportsPanel() {
  const profile = useAuthStore((s) => s.profile);
  const isManager = profile?.role === "manager";
  const queryClient = useQueryClient();
  const configQ = useCommissionReportConfig();
  const reportConfig = configQ.data;
  const [section, setSection] = useState<Section>("summary");
  const [range, setRange] = useState<DateRange>(() => presetRange("this-month"));
  const [quickRange, setQuickRange] = useState("");
  const [downloading, setDownloading] = useState(false);
  // A synchronous fence covers rapid events before the disabled controls
  // render. The exact selected days and section remain fixed for this export.
  const exportLock = useRef(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const logDownload = useLogDownload();
  const activeSection: Section = isManager ? section : section === "expenses" ? "expenses" : "payments";
  const personalKey = isManager ? undefined : profile?.key;
  const validRange = validReportRange(range);

  const period = validRange ? reportPeriodScope(range) : null;

  const needsPayments = validRange && Boolean(isManager || personalKey) && (activeSection === "payments" || activeSection === "summary");
  const needsExpenses = validRange && Boolean(isManager || personalKey) && (activeSection === "expenses" || activeSection === "summary");
  const needsCommission = validRange && isManager && (activeSection === "commission" || activeSection === "summary");
  const needsPayroll = validRange && isManager && (activeSection === "payroll" || activeSection === "summary");

  const paymentsQ = usePaymentsReport(range, needsPayments, personalKey);
  const expensesQ = useExpensesReport(range, needsExpenses, personalKey);
  const commissionQ = useCommissionReport(range, needsCommission);
  const payrollQ = usePayrollReport(range, needsPayroll);

  const required = [
    { enabled: needsPayments, query: paymentsQ, key: financeReportKeys.payments(range, personalKey) },
    { enabled: needsExpenses, query: expensesQ, key: financeReportKeys.expenses(range, personalKey) },
    { enabled: needsCommission, query: commissionQ, key: financeReportKeys.commission(range) },
    { enabled: needsPayroll, query: payrollQ, key: financeReportKeys.payroll(range) },
  ].filter(source => source.enabled);
  const exportSources = [...required, { query: configQ, key: ["commission-report-config"] as const }];
  const waiting = exportSources.some(({ query }) => query.fetchStatus !== "idle");
  const paused = exportSources.some(({ query }) => query.isPaused);
  const readFailed = required.some(({ query }) => query.isError);
  const configFailed = configQ.isError;
  const reportReady = required.length > 0 && required.every(({ query }) => query.isSuccess && query.fetchStatus === "idle");
  const exportReady = reportReady && configQ.isSuccess && configQ.fetchStatus === "idle";

  const summary = useMemo(() => {
    const collected = (paymentsQ.data ?? []).filter((r) => r.status === "approved").reduce((s, r) => s + r.amount, 0);
    const expensesTotal = (expensesQ.data ?? []).filter((r) => r.status === "approved").reduce((s, r) => s + r.amount, 0);
    const commissionTotal = (commissionQ.data ?? []).reduce((s, r) => s + r.total, 0);
    const payrollTotal = (payrollQ.data ?? []).reduce((s, r) => s + r.net, 0);
    return { collected, expensesTotal, commissionTotal, payrollTotal, net: collected - expensesTotal - commissionTotal - payrollTotal };
  }, [paymentsQ.data, expensesQ.data, commissionQ.data, payrollQ.data]);

  async function download() {
    if (!profile || !reportConfig || !validRange || !exportReady || exportLock.current) return;
    exportLock.current = true;
    setDownloading(true);
    setDownloadError(null);
    try {
      const fname = `${isManager ? "" : "my_"}${activeSection}_report_${range.start}_${range.end}.pdf`;
      const { companyName, logoImage } = reportConfig;
      await saveFreshReport({
        sources: exportSources.map(({ query, key }) => ({
          displayed: query.data,
          read: () => queryClient.getQueryState(key),
        })),
        build: async () => {
          if (activeSection === "payments") return buildPaymentsReportPdf(range, paymentsQ.data ?? [], companyName, profile.name, logoImage);
          if (activeSection === "expenses") return buildExpensesReportPdf(range, expensesQ.data ?? [], companyName, profile.name, logoImage);
          if (activeSection === "commission") return buildCommissionReportRangePdf(range, commissionQ.data ?? [], companyName, profile.name, logoImage);
          if (activeSection === "payroll") return buildPayrollReportPdf(range, payrollQ.data ?? [], companyName, profile.name, logoImage);
          return buildSummaryReportPdf(range, paymentsQ.data ?? [], expensesQ.data ?? [], commissionQ.data ?? [], payrollQ.data ?? [], companyName, profile.name, logoImage);
        },
        save: (doc) => {
          const active = useAuthStore.getState().profile;
          if (active?.key !== profile.key || active.role !== profile.role) {
            throw new Error("Your sign-in changed. Please reopen the report before downloading.");
          }
          doc.save(fname);
          logDownload(fname, "pdf", doc.output("datauristring"));
        },
      });
    } catch (error) {
      setDownloadError(error instanceof Error ? error.message : "Could not create the PDF.");
    } finally {
      exportLock.current = false;
      setDownloading(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-medium">Reports</h2>
        <p className="text-sm text-muted-foreground">
          {isManager ? "Pick a company section and date range, then download its PDF report." : "Review your own payments and expenses for a date range, then download a PDF."}
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-4 py-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1.5">
              <Label>Section</Label>
              <Select value={activeSection} disabled={downloading} onValueChange={(v) => { if (!exportLock.current) setSection(v as Section); }}>
                <SelectTrigger className="w-44">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {isManager && <SelectItem value="summary">Financial summary</SelectItem>}
                  <SelectItem value="payments">{isManager ? "Payments" : "My payments"}</SelectItem>
                  <SelectItem value="expenses">{isManager ? "Expenses" : "My expenses"}</SelectItem>
                  {isManager && <SelectItem value="commission">Commission</SelectItem>}
                  {isManager && <SelectItem value="payroll">Payroll</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>Quick range</Label>
              <Select value={quickRange} disabled={downloading} onValueChange={(v) => {
                if (exportLock.current) return;
                setQuickRange(v);
                setRange(presetRange(v));
              }}>
                <SelectTrigger className="w-40">
                  <SelectValue placeholder="Custom" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="this-month">This month</SelectItem>
                  <SelectItem value="last-month">Last month</SelectItem>
                  <SelectItem value="this-quarter">This quarter</SelectItem>
                  <SelectItem value="this-year">This year</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>From</Label>
              <Input type="date" value={range.start} disabled={downloading} onChange={(e) => { if (exportLock.current) return; setQuickRange(""); setRange((r) => ({ ...r, start: e.target.value })); }} className="w-40" />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label>To</Label>
              <Input type="date" value={range.end} disabled={downloading} onChange={(e) => { if (exportLock.current) return; setQuickRange(""); setRange((r) => ({ ...r, end: e.target.value })); }} className="w-40" />
            </div>
            <Button onClick={download} disabled={downloading || !validRange || !exportReady}>
              <Download data-icon="inline-start" />
              {downloading ? "Preparing PDF…" : paused ? "Waiting for connection…" : waiting ? "Updating report…" : "Download PDF"}
            </Button>
          </div>
          {downloading && <p role="status" className="text-xs text-muted-foreground">Report section and dates are locked while the PDF prepares.</p>}
          {!validRange && <p role="alert" className="text-sm text-destructive">Choose a valid date range with From on or before To.</p>}
          {(readFailed || configFailed) && (
            <div className="flex flex-wrap items-center gap-2">
              <p role="alert" className="text-sm text-destructive">The complete report could not be loaded. No PDF can be saved yet.</p>
              <Button type="button" size="sm" variant="outline" disabled={waiting} onClick={() => {
                setDownloadError(null);
                for (const { query } of exportSources) {
                  if (query.isError) void query.refetch();
                }
              }}>Retry report</Button>
            </div>
          )}
          {downloadError && <p role="alert" className="text-sm text-destructive">{downloadError}</p>}
        </CardContent>
      </Card>

      {!reportReady ? (
        validRange && !readFailed && !paused && required.length > 0 ? <Skeleton className="h-48 w-full" /> : null
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Preview</CardTitle>
            <CardDescription>
              {activeSection === "summary" ? "Financial summary" : activeSection[0].toUpperCase() + activeSection.slice(1)} · {activeSection === "commission" || activeSection === "payroll" ? `Full months: ${period?.monthLabel}` : period?.dayLabel}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {activeSection === "summary" && (
              <div className="flex flex-col gap-3">
                <div className="rounded-md border border-border p-3 text-xs text-muted-foreground">
                  <p>Payments and expenses: {period?.dayLabel}</p>
                  <p>Commission and payroll: full months {period?.monthLabel} (payroll includes all run statuses).</p>
                  {period?.mixed && <p className="mt-1 font-medium text-foreground">Net combines these different periods; it is not a day-only net.</p>}
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  {[
                    { label: "Collected", value: summary.collected },
                    { label: "Expenses", value: -summary.expensesTotal },
                    { label: "Commission", value: -summary.commissionTotal },
                    { label: "Payroll", value: -summary.payrollTotal },
                    { label: period?.mixed ? "Net (mixed periods)" : "Net", value: summary.net },
                  ].map((item) => (
                    <div key={item.label} className="rounded-md border border-border p-3">
                      <div className="text-xs text-muted-foreground">{item.label}</div>
                      <div className="font-medium tabular-nums">{money(item.value)}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {activeSection === "payments" && <p className="text-sm text-muted-foreground">{(paymentsQ.data ?? []).length} payment(s) in range · {money((paymentsQ.data ?? []).filter((r) => r.status === "approved").reduce((s, r) => s + r.amount, 0))} approved</p>}
            {activeSection === "expenses" && <p className="text-sm text-muted-foreground">{(expensesQ.data ?? []).length} expense(s) in range · {money((expensesQ.data ?? []).filter((r) => r.status === "approved").reduce((s, r) => s + r.amount, 0))} approved</p>}
            {activeSection === "commission" && <p className="text-sm text-muted-foreground">{(commissionQ.data ?? []).length} agent-month row(s) · {money((commissionQ.data ?? []).reduce((s, r) => s + r.total, 0))} total</p>}
            {activeSection === "payroll" && <p className="text-sm text-muted-foreground">{(payrollQ.data ?? []).length} payee-run row(s) · {money((payrollQ.data ?? []).reduce((s, r) => s + r.net, 0))} total net pay (all run statuses)</p>}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
