"use client";

import { useQuery } from "@tanstack/react-query";

import { requireSupabase } from "@/lib/supabase.client";
import { readForLeadIds } from "@/webnext/shared/lib/scopedEngagementRead";
import { readFinanceReportPages } from "./read-finance-report-pages";
import { readFinanceLedgerSnapshot } from "./finance-ledger-snapshot";

// Real cross-section Report Builder (Accounting app, Part B.10 --
// docs/plans/05-accounting-app-blueprint.md). Real domain research: a
// professional accounting system's core reports are transaction detail
// (ledger-style, filterable by date/status), category/agent breakdowns,
// and a summary income-style statement (revenue in vs expenses/payroll/
// commission out) -- apache/superset (already catalogued in this
// project's OSS strategy memory, LOW literal-merge feasibility) is the
// UX/feature reference for "pick a data source, pick filters, render a
// table or chart," not its code. Every report here reads real live data
// for the real section + date range picked, nothing pre-aggregated or
// faked.
export interface DateRange {
  start: string; // YYYY-MM-DD
  end: string; // YYYY-MM-DD
}

export const financeReportKeys = {
  payments: (range: DateRange, owner?: string, snapshot = false) => ["report-payments", range, owner ?? "company", ...(snapshot ? ["snapshot-v1"] : [])] as const,
  expenses: (range: DateRange, owner?: string, snapshot = false) => ["report-expenses", range, owner ?? "company", ...(snapshot ? ["snapshot-v1"] : [])] as const,
  commission: (range: DateRange) => ["report-commission", range] as const,
  payroll: (range: DateRange) => ["report-payroll", range] as const,
};

function within(date: string, start: string, end: string) {
  return typeof date === "string" && date >= start && date <= end;
}

export interface PaymentsReportRow {
  leadName: string;
  agentKey: string;
  amount: number;
  paymentMethod: string | null;
  status: string;
  paymentDate: string;
}

export function usePaymentsReport(range: DateRange, enabled: boolean, agentKey?: string, snapshot = false) {
  return useQuery({
    queryKey: financeReportKeys.payments(range, agentKey, snapshot),
    enabled,
    queryFn: async ({ signal }): Promise<PaymentsReportRow[]> => {
      const sb = requireSupabase();
      if (snapshot) return readFinanceLedgerSnapshot(sb, "payments", range, agentKey, signal);
      type Raw = { id: string; client_name: string | null; agent_key: string; amount: number; payment_method: string | null; status: string; payment_date: string; leads: { name: string } | { name: string }[] | null };
      const rows = await readFinanceReportPages<Raw>((from, to) => {
        let query = sb.from("payments").select("id,client_name,agent_key,amount,payment_method,status,payment_date,leads(name)", { count: "exact" })
          .gte("payment_date", range.start).lte("payment_date", range.end);
        if (agentKey) query = query.eq("agent_key", agentKey);
        return query.order("payment_date").order("id").range(from, to).abortSignal(signal);
      }, row => row.id, row => within(row.payment_date, range.start, range.end) && (!agentKey || row.agent_key === agentKey), signal);
      return rows.map((r) => ({
        leadName: Array.isArray(r.leads) ? (r.leads[0]?.name ?? r.client_name ?? "Unknown") : (r.leads?.name ?? r.client_name ?? "Unknown"),
        agentKey: r.agent_key,
        amount: Number(r.amount),
        paymentMethod: r.payment_method,
        status: r.status,
        paymentDate: r.payment_date,
      }));
    },
  });
}

export interface ExpensesReportRow {
  category: string;
  amount: number;
  paymentMethod: string;
  status: string;
  expenseDate: string;
  loggedByName: string | null;
}

export function useExpensesReport(range: DateRange, enabled: boolean, loggedBy?: string, snapshot = false) {
  return useQuery({
    queryKey: financeReportKeys.expenses(range, loggedBy, snapshot),
    enabled,
    queryFn: async ({ signal }): Promise<ExpensesReportRow[]> => {
      const sb = requireSupabase();
      if (snapshot) return readFinanceLedgerSnapshot(sb, "expenses", range, loggedBy, signal);
      type Raw = { id: string; category: string; amount: number; payment_method: string | null; status: string; expense_date: string; logged_by: string | null; logged_by_name: string | null };
      const rows = await readFinanceReportPages<Raw>((from, to) => {
        let query = sb.from("expenses").select("id,category,amount,payment_method,status,expense_date,logged_by,logged_by_name", { count: "exact" })
          .gte("expense_date", range.start).lte("expense_date", range.end);
        if (loggedBy) query = query.eq("logged_by", loggedBy);
        return query.order("expense_date").order("id").range(from, to).abortSignal(signal);
      }, row => row.id, row => within(row.expense_date, range.start, range.end) && (!loggedBy || row.logged_by === loggedBy), signal);
      return rows.map((r) => ({
        category: r.category,
        amount: Number(r.amount),
        paymentMethod: r.payment_method ?? "—",
        status: r.status,
        expenseDate: r.expense_date,
        loggedByName: r.logged_by_name,
      }));
    },
  });
}

export interface CommissionReportRow {
  month: string;
  agentKey: string;
  agentName: string;
  personal: number;
  poolShare: number;
  total: number;
}

function monthsBetween(start: string, end: string): string[] {
  const months: string[] = [];
  let cursor = start.slice(0, 7);
  const endMonth = end.slice(0, 7);
  while (cursor <= endMonth) {
    if (months.length >= 120) throw new Error("Choose a Commission report range of no more than 120 months.");
    months.push(cursor);
    const [y, m] = cursor.split("-").map(Number);
    const next = new Date(Date.UTC(y, m, 1));
    cursor = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}`;
  }
  return months;
}

export function useCommissionReport(range: DateRange, enabled: boolean) {
  return useQuery({
    queryKey: financeReportKeys.commission(range),
    enabled,
    queryFn: async ({ signal }): Promise<CommissionReportRow[]> => {
      const sb = requireSupabase();
      const months = monthsBetween(range.start, range.end);
      const rows: CommissionReportRow[] = [];
      for (const month of months) {
        type Raw = { agent_key: string; agent_name: string; personal: number; pool_share: number; total: number };
        const monthRows = await readFinanceReportPages<Raw>((from, to) =>
          sb.rpc("get_commission_breakdown", { p_month: month, p_agent_key: null }, { count: "exact" })
            .order("agent_key").range(from, to).abortSignal(signal),
          row => row.agent_key, () => true, signal);
        for (const r of monthRows) {
          if (Number(r.total) === 0) continue;
          rows.push({ month, agentKey: r.agent_key, agentName: r.agent_name, personal: Number(r.personal), poolShare: Number(r.pool_share), total: Number(r.total) });
        }
      }
      return rows;
    },
  });
}

export interface PayrollReportRow {
  period: string;
  staffName: string;
  staffKey: string;
  net: number;
  status: string;
}

export function usePayrollReport(range: DateRange, enabled: boolean) {
  return useQuery({
    queryKey: financeReportKeys.payroll(range),
    enabled,
    queryFn: async ({ signal }): Promise<PayrollReportRow[]> => {
      const sb = requireSupabase();
      const startMonth = range.start.slice(0, 7);
      const endMonth = range.end.slice(0, 7);
      type Run = { id: string; period: string; status: string };
      type Line = { id: string; payroll_run_id: string; payroll_staff_id: string; staff_name: string; component_type: string; amount: number };
      const runRows = await readFinanceReportPages<Run>((from, to) =>
        sb.from("payroll_runs").select("id,period,status", { count: "exact" }).gte("period", startMonth).lte("period", endMonth)
          .order("period").order("id").range(from, to).abortSignal(signal),
        row => row.id, row => within(row.period, startMonth, endMonth), signal);
      const lines = await readForLeadIds(runRows.map(row => row.id), (runIds) => {
        const allowedRuns = new Set(runIds);
        return readFinanceReportPages<Line>((from, to) => sb.from("payroll_run_lines")
          .select("id,payroll_run_id,payroll_staff_id,staff_name,component_type,amount", { count: "exact" })
          .in("payroll_run_id", runIds).order("id").range(from, to).abortSignal(signal),
        row => row.id, row => allowedRuns.has(row.payroll_run_id) && Boolean(row.payroll_staff_id), signal);
      });
      const byRunStaff = new Map<string, Map<string, { name: string; net: number }>>();
      for (const line of lines) {
        const staff = byRunStaff.get(line.payroll_run_id) ?? new Map<string, { name: string; net: number }>();
        const payee = staff.get(line.payroll_staff_id) ?? { name: line.staff_name, net: 0 };
        const delta = line.component_type === "earning" ? Number(line.amount) : -Number(line.amount);
        staff.set(line.payroll_staff_id, { name: payee.name, net: payee.net + delta });
        byRunStaff.set(line.payroll_run_id, staff);
      }
      const rows: PayrollReportRow[] = [];
      for (const run of runRows) {
        for (const [staffKey, payee] of byRunStaff.get(run.id) ?? []) {
          rows.push({ period: run.period, staffKey, staffName: payee.name, net: payee.net, status: run.status });
        }
      }
      return rows;
    },
  });
}
