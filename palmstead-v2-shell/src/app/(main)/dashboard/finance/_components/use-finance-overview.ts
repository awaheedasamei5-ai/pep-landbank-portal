"use client";

import { useQuery } from "@tanstack/react-query";

import { monthKey, shiftMonth, today } from "@/lib/palmstead/format";
import { requireSupabase } from "@/lib/supabase.client";
import { completePendingCount, pendingReceiptCount, type PendingReceipt } from "./finance-overview-approvals";
import { approvedSpending, type OverviewAdvance, type OverviewExpense,
  type OverviewRequest, type OverviewRetirement } from "./finance-overview-spending";

// Real Finance Overview (Part B.2 -- docs/plans/04-finance-app-plan.md).
// Built after Payments + Expenses so its KPIs read from real ledgers, not
// empty shells. Same real source-of-truth columns as the dashboard's own
// MetricCards (leads.grand_total/amt_paid) for collected/outstanding, so
// the two screens can never silently disagree with each other.
//
// monthlyTrend/categoryBreakdown exist so the Overview tab can carry real
// charts (a 6-month collected-vs-expenses bar chart, a category spend
// breakdown) in the same visual language as the shell's own finance-v1
// template reference, rather than four flat KPI cards and nothing else.
export interface FinanceOverview {
  collectedThisMonth: number;
  outstanding: number;
  expenseBurnThisMonth: number;
  pendingPaymentsCount: number;
  pendingExpensesCount: number;
  pendingReceiptsCount: number;
  monthlyTrend: { month: string; collected: number; expenses: number }[];
  categoryBreakdown: { category: string; amount: number }[];
}

// Each provider response is one bounded read. A capped or unverifiable source
// must never be summed as if it contained the whole ledger. Do not page here:
// row counts alone cannot detect a correction spanning multiple requests.
export function completeOverviewRows<T>(response: { data: unknown; count: number | null; error: unknown }): T[] {
  if (response.error || !Array.isArray(response.data) || response.count !== response.data.length) {
    throw new Error("The Finance overview could not verify that it received all records.");
  }
  return response.data as T[];
}

async function fetchFinanceOverview(scope: { isManager: boolean; agentKey: string | undefined }, signal: AbortSignal): Promise<FinanceOverview> {
  if (!scope.isManager && !scope.agentKey) {
    throw new Error("Accounting overview requires a signed-in staff profile.");
  }
  const sb = requireSupabase();
  const thisMonth = today().slice(0, 7);
  const sixMonthsAgoStart = `${shiftMonth(thisMonth, -5)}-01`;

  let paymentsQuery = sb.from("payments").select("amount,status,payment_date,agent_key", { count: "exact" }).gte("payment_date", sixMonthsAgoStart);
  let leadsQuery = sb.from("leads").select("agent_key,grand_total,amt_paid", { count: "exact" }).is("deleted_at", null);
  let expensesQuery = sb.from("expenses").select("amount,status,expense_date,logged_by,category", { count: "exact" }).gte("expense_date", sixMonthsAgoStart);
  let pendingPaymentsQuery = sb.from("payments").select("id", { count: "exact", head: true }).eq("status", "pending");
  let pendingExpensesQuery = sb.from("expenses").select("id", { count: "exact", head: true }).eq("status", "pending");
  const pendingReceiptsQuery = sb.from("finance_request_receipt_submissions")
    .select("id,advance_id", { count: "exact" }).eq("status", "pending");
  const retirementsQuery = sb.from("finance_request_retirements")
    .select("id,advance_id,amount,expense_date", { count: "exact" }).gte("expense_date", sixMonthsAgoStart);

  if (!scope.isManager && scope.agentKey) {
    paymentsQuery = paymentsQuery.eq("agent_key", scope.agentKey);
    leadsQuery = leadsQuery.eq("agent_key", scope.agentKey);
    expensesQuery = expensesQuery.eq("logged_by", scope.agentKey);
    pendingPaymentsQuery = pendingPaymentsQuery.eq("agent_key", scope.agentKey);
    pendingExpensesQuery = pendingExpensesQuery.eq("logged_by", scope.agentKey);
  }

  const [paymentsRes, leadsRes, expensesRes, retirementsRes, pendingPaymentsRes, pendingExpensesRes, pendingReceiptsRes] = await Promise.all([
    paymentsQuery.abortSignal(signal),
    leadsQuery.abortSignal(signal),
    expensesQuery.abortSignal(signal),
    retirementsQuery.abortSignal(signal),
    pendingPaymentsQuery.abortSignal(signal),
    pendingExpensesQuery.abortSignal(signal),
    pendingReceiptsQuery.abortSignal(signal),
  ]);
  signal.throwIfAborted();

  const payments = completeOverviewRows<{ amount: number; status: string; payment_date: string }>(paymentsRes);
  const leads = completeOverviewRows<{ grand_total: number | null; amt_paid: number | null }>(leadsRes);
  const expenses = completeOverviewRows<OverviewExpense>(expensesRes);
  const retirements = completeOverviewRows<OverviewRetirement>(retirementsRes);
  const pendingPaymentsCount = completePendingCount(pendingPaymentsRes);
  const pendingExpensesCount = completePendingCount(pendingExpensesRes);
  const pendingReceipts = completeOverviewRows<PendingReceipt>(pendingReceiptsRes);
  let advances: OverviewAdvance[] = [];
  let requests: OverviewRequest[] = [];
  let staffId: string | undefined;
  if (retirements.length || pendingReceipts.length) {
    const advanceRes = await sb.from("finance_request_advances")
      .select("id,request_id", { count: "exact" })
      .in("id", [...new Set([...retirements, ...pendingReceipts].map((row) => row.advance_id))]).abortSignal(signal);
    advances = completeOverviewRows<OverviewAdvance>(advanceRes);
    if (!advances.length) throw new Error("Retired expenses have no visible advances; spending totals are unavailable.");
    const requestRes = await sb.from("finance_requests")
      .select("id,requester_id,category", { count: "exact" })
      .in("id", [...new Set(advances.map((row) => row.request_id))]).abortSignal(signal);
    requests = completeOverviewRows<OverviewRequest>(requestRes);
    if (!scope.isManager) {
      const auth = await sb.auth.getUser();
      if (auth.error || !auth.data.user) throw new Error("The Finance overview needs a valid staff session.");
      staffId = auth.data.user.id;
    }
  }

  const approvedPayments = payments.filter((p) => p.status === "approved");
  const approvedExpenses = approvedSpending(expenses, retirements, advances, requests, staffId);
  const pendingReceiptsCount = pendingReceiptCount(pendingReceipts, advances, requests, staffId);

  const collectedThisMonth = approvedPayments.filter((p) => monthKey(p.payment_date) === thisMonth).reduce((s, p) => s + Number(p.amount), 0);
  const outstanding = leads.reduce((s, l) => s + Math.max(Number(l.grand_total ?? 0) - Number(l.amt_paid ?? 0), 0), 0);
  const expenseBurnThisMonth = approvedExpenses.filter((e) => monthKey(e.expenseDate) === thisMonth).reduce((s, e) => s + e.amount, 0);

  const months = Array.from({ length: 6 }, (_, i) => shiftMonth(thisMonth, i - 5));
  const monthlyTrend = months.map((mk) => ({
    month: mk,
    collected: approvedPayments.filter((p) => monthKey(p.payment_date) === mk).reduce((s, p) => s + Number(p.amount), 0),
    expenses: approvedExpenses.filter((e) => monthKey(e.expenseDate) === mk).reduce((s, e) => s + e.amount, 0),
  }));

  const categoryMap = new Map<string, number>();
  for (const e of approvedExpenses.filter((e) => monthKey(e.expenseDate) === thisMonth)) {
    categoryMap.set(e.category, (categoryMap.get(e.category) ?? 0) + e.amount);
  }
  const categoryBreakdown = [...categoryMap.entries()].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);

  return {
    collectedThisMonth,
    outstanding,
    expenseBurnThisMonth,
    pendingPaymentsCount,
    pendingExpensesCount,
    pendingReceiptsCount,
    monthlyTrend,
    categoryBreakdown,
  };
}

export function useFinanceOverview(isManager: boolean, agentKey: string | undefined) {
  return useQuery({
    queryKey: ["finance-overview", isManager, agentKey],
    queryFn: ({ signal }) => fetchFinanceOverview({ isManager, agentKey }, signal),
    enabled: isManager || Boolean(agentKey),
  });
}

