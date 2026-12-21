"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { onlineManager, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { amountToCents, BUDGET_MONTHS, evenBudgetMonths, monthlyBudgetTotal } from "@/lib/finance/budget-months";
import { type BudgetYearChoice, ghanaBudgetYear, resolveBudgetYear } from "@/lib/finance/budget-year";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useGhanaAttendanceDay } from "@/webnext/features/attendance/hooks/useGhanaAttendanceDay";

import { BudgetCoverageExceptions } from "./budget-coverage-exceptions";
import { BudgetExpenseDrill } from "./budget-expense-drill";
import {
  type BudgetCommitment,
  type BudgetVerifiedExpense,
  budgetCommitmentMap,
  budgetVerifiedExpenseMap,
  completeBudgetRows,
} from "./finance-budget-completeness";
import { checkedMonthlyActuals, type MonthlyActual, periodTotals } from "./finance-monthly-actuals";

type Budget = {
  id: string;
  department_id: string;
  fiscal_year: number;
  category: string;
  revision: number;
  amount: number;
  status: string;
  reason: string;
  created_by: string;
  activated_at: string | null;
};
type Department = { id: string; name: string; active: boolean };
type BudgetMonth = { budget_id: string; month_number: number; amount: number };
type ReceiptIntegrity = {
  budget_id: string;
  receipt_count: number;
  unreconciled_count: number;
  receipt_amount: number;
};

const money = (amount: number) => new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(amount);
const validAmount = (value: string) => /^\d{1,12}(?:\.\d{1,2})?$/.test(value) && Number(value) > 0;

function formatVariancePeriodScope([firstMonth, lastMonth]: number[], fiscalYear: string) {
  const start = BUDGET_MONTHS[firstMonth - 1];
  const end = BUDGET_MONTHS[lastMonth - 1];
  const months = firstMonth === lastMonth ? start : `${start}–${end}`;
  return fiscalYear === "all" ? `${months} in each fiscal year` : `${months} ${fiscalYear}`;
}

export function BudgetsPanel() {
  const profile = useAuthStore((state) => state.profile);
  const manager = profile?.role === "manager";
  const qc = useQueryClient();
  const [departmentId, setDepartmentId] = useState("");
  const currentGhanaYear = useGhanaAttendanceDay().slice(0, 4);
  const [yearChoice, setYearChoice] = useState<BudgetYearChoice>(null);
  const [yearReviewRequested, setYearReviewRequested] = useState(false);
  const year = yearChoice?.value ?? currentGhanaYear;
  const needsYearReview = yearReviewRequested && yearChoice?.source === "implicit";
  const reviewYear = needsYearReview ? ghanaBudgetYear() : currentGhanaYear;
  const freezeDefaultYear = (value: string) => {
    if (!value.trim()) return;
    const valueAtFirstInput = ghanaBudgetYear();
    setYearChoice((choice) => choice ?? { value: valueAtFirstInput, source: "implicit" });
  };
  const chooseYear = (value: string) => {
    setYearChoice({ value, source: "selected" });
    setYearReviewRequested(false);
  };
  const [category, setCategory] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [createMonths, setCreateMonths] = useState<string[]>(Array(12).fill(""));
  const [showCreateMonths, setShowCreateMonths] = useState(false);
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null);
  const [editMonths, setEditMonths] = useState<string[]>(Array(12).fill(""));
  const [message, setMessage] = useState("");
  const [reportYear, setReportYear] = useState("all");
  const [reportDepartment, setReportDepartment] = useState("all");
  const [reportCategory, setReportCategory] = useState("all");
  const [reportPeriod, setReportPeriod] = useState("year");
  const [drill, setDrill] = useState<{ budget: Budget; sourceKind: "staff" | "vendor" | "all" } | null>(null);
  const [preparingVariance, setPreparingVariance] = useState(false);
  const [varianceMessage, setVarianceMessage] = useState("");
  const varianceRequest = useRef<AbortController | null>(null);
  const varianceScope = useRef<object | null>(null);
  useLayoutEffect(() => {
    varianceScope.current = {};
    return () => {
      varianceScope.current = null;
      varianceRequest.current?.abort();
    };
  }, [reportYear, reportDepartment, reportCategory, reportPeriod, profile?.key, profile?.active, profile?.role]);
  const readBudgetData = async (signal: AbortSignal) => {
    const sb = requireSupabase();
    const auth = await sb.auth.getUser();
    signal.throwIfAborted();
    if (auth.error || !auth.data.user) throw new Error("Your session has expired. Please sign in again.");
    const [budgets, departments, commitments, expenses, roles, monthRecords, integrity, monthlyActuals] =
      await Promise.all([
        sb
          .from("finance_budgets")
          .select("id,department_id,fiscal_year,category,revision,amount,status,reason,created_by,activated_at", {
            count: "exact",
          })
          .order("fiscal_year", { ascending: false })
          .order("category").abortSignal(signal),
        sb.from("finance_departments").select("id,name,active", { count: "exact" }).order("name").abortSignal(signal),
        sb.rpc("finance_budget_commitments", {}, { count: "exact" }).abortSignal(signal),
        sb.rpc("finance_budget_verified_expense", {}, { count: "exact" }).abortSignal(signal),
        sb
          .from("finance_role_assignments")
          .select("finance_role", { count: "exact" })
          .eq("profile_id", auth.data.user.id)
          .is("revoked_at", null).abortSignal(signal),
        sb.from("finance_budget_months").select("budget_id,month_number,amount", { count: "exact" }).abortSignal(signal),
        sb.rpc("finance_budget_receipt_integrity", {}, { count: "exact" }).abortSignal(signal),
        sb.rpc("finance_budget_monthly_actuals", {}, { count: "exact" }).abortSignal(signal),
      ]);
    signal.throwIfAborted();
    const budgetRows = completeBudgetRows<Budget>(budgets);
    const departmentRows = completeBudgetRows<Department>(departments);
    const commitmentRows = completeBudgetRows<BudgetCommitment>(commitments);
    const expenseRows = completeBudgetRows<BudgetVerifiedExpense>(expenses);
    const roleRows = completeBudgetRows<{ finance_role: string }>(roles);
    const monthRows = completeBudgetRows<BudgetMonth>(monthRecords);
    const integrityRows = completeBudgetRows<ReceiptIntegrity>(integrity);
    const actualRows = completeBudgetRows<MonthlyActual>(monthlyActuals);
    const actualsByBudget = checkedMonthlyActuals(
      actualRows,
      budgetRows.filter((row) => row.status === "active").map((row) => row.id),
    );
    const integrityByBudget: Record<string, ReceiptIntegrity> = Object.create(null);
    for (const row of integrityRows) {
      if (
        !row.budget_id ||
        Object.hasOwn(integrityByBudget, row.budget_id) ||
        !Number.isSafeInteger(Number(row.receipt_count)) ||
        !Number.isSafeInteger(Number(row.unreconciled_count)) ||
        Number(row.receipt_count) < 0 ||
        Number(row.unreconciled_count) < 0 ||
        Number(row.unreconciled_count) > Number(row.receipt_count) ||
        !Number.isFinite(Number(row.receipt_amount)) ||
        Number(row.receipt_amount) < 0
      ) {
        throw new Error("The budget receipt review could not be verified. Refresh before using these figures.");
      }
      integrityByBudget[row.budget_id] = row;
    }
    for (const row of expenseRows) {
      const checked = integrityByBudget[row.budget_id];
      if (
        !checked ||
        Number(checked.unreconciled_count) !== 0 ||
        Number(row.verified_expense) !== Number(checked.receipt_amount)
      ) {
        throw new Error("The budget expense and receipt journal disagree. Refresh before using these figures.");
      }
    }
    const monthsByBudget: Record<string, (number | null)[]> = {};
    for (const row of monthRows) {
      const amount = Number(row.amount);
      if (
        !row.budget_id ||
        !Number.isInteger(row.month_number) ||
        row.month_number < 1 ||
        row.month_number > 12 ||
        !Number.isFinite(amount) ||
        amount < 0 ||
        !Number.isSafeInteger(Math.round(amount * 100)) ||
        amount !== Math.round(amount * 100) / 100
      ) {
        throw new Error("The monthly budget plan could not be verified. Refresh before using it.");
      }
      const months = monthsByBudget[row.budget_id] ?? Array(12).fill(null);
      if (months[row.month_number - 1] !== null) {
        throw new Error("The monthly budget plan has duplicate months.");
      }
      months[row.month_number - 1] = amount;
      monthsByBudget[row.budget_id] = months;
    }
    return {
      budgets: budgetRows,
      departments: departmentRows,
      commitments: budgetCommitmentMap(commitmentRows),
      expenses: budgetVerifiedExpenseMap(expenseRows),
      roles: roleRows,
      monthsByBudget,
      integrityByBudget,
      actualsByBudget,
      canActivate: roleRows.some((r) => r.finance_role === "finance_head"),
      userId: auth.data.user.id,
    };
  };
  const query = useQuery({
    queryKey: ["finance-budgets", profile?.key],
    enabled: !!profile?.key && profile.active,
    queryFn: ({ signal }) => readBudgetData(signal),
  });
  const mutation = useMutation({
    mutationFn: async (action: { kind: "create"; fiscalYear: number } | { kind: "activate" | "distribute"; id: string }) => {
      const sb = requireSupabase();
      let result: { error: { message: string } | null } = { error: null };
      if (action.kind === "create") {
        result = await sb.rpc("finance_create_distributed_budget", {
          p_department_id: departmentId,
          p_fiscal_year: action.fiscalYear,
          p_category: category.trim(),
          p_amount: Number(amount),
          p_reason: reason.trim(),
          p_monthly_amounts: createMonths.map(Number),
        });
      } else if (action.kind === "distribute") {
        result = await sb.rpc("finance_set_budget_months", {
          p_budget_id: action.id,
          p_amounts: editMonths.map(Number),
        });
      } else {
        result = await sb.rpc("finance_activate_budget", { p_budget_id: action.id });
      }
      if (result.error) throw result.error;
      return action.kind;
    },
    onSuccess: async (kind) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["finance-budgets"] }),
        qc.invalidateQueries({ queryKey: ["finance-budget-coverage-exceptions"] }),
        qc.invalidateQueries({ queryKey: ["finance-vendor-budget-hint"] }),
      ]);
      if (kind === "create")
        setMessage("Draft created with its monthly plan. A different Head of Finance must activate it.");
      if (kind === "distribute") setMessage("Draft monthly plan saved.");
      if (kind === "activate") setMessage("Budget activated.");
      if (kind === "create") {
        setCategory("");
        setAmount("");
        setReason("");
        setCreateMonths(Array(12).fill(""));
        setShowCreateMonths(false);
        setYearChoice(null);
        setYearReviewRequested(false);
      }
      if (kind === "distribute") setEditingBudgetId(null);
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Could not save budget."),
  });
  const data = query.data;
  const canSeeCommitments =
    manager || data?.canActivate || data?.roles?.some((role) => role.finance_role === "department_head");
  const departmentName = (id: string) => data?.departments.find((d) => d.id === id)?.name ?? "Department";
  const canShowCommitment = (budget: Budget) =>
    budget.status === "active" &&
    Boolean(canSeeCommitments) &&
    Boolean(data && Object.hasOwn(data.commitments, budget.id));
  const canShowExpense = (budget: Budget) =>
    budget.status === "active" &&
    Boolean(canSeeCommitments) &&
    Boolean(data && Object.hasOwn(data.expenses, budget.id));
  const committed = (budget: Budget) => data?.commitments[budget.id] ?? 0;
  const verifiedExpense = (budget: Budget) => data?.expenses[budget.id] ?? 0;
  const hasUnreconciledExpense = (budget: Budget) =>
    Number(data?.integrityByBudget[budget.id]?.unreconciled_count ?? 0) > 0;
  const expenseLabel = (budget: Budget) => {
    if (hasUnreconciledExpense(budget)) return "Posting needs review";
    if (canShowExpense(budget)) return money(verifiedExpense(budget));
    return "—";
  };
  const createTotal = monthlyBudgetTotal(createMonths);
  const annualCents = amountToCents(amount);
  const createDistributionValid = annualCents !== null && annualCents > 0 && createTotal === annualCents;
  const editingBudget = data?.budgets.find((budget) => budget.id === editingBudgetId);
  const editingTotal = monthlyBudgetTotal(editMonths);
  const editingCents = editingBudget ? Math.round(Number(editingBudget.amount) * 100) : null;
  const hasCompleteDistribution = (budget: Budget) => {
    const months = data?.monthsByBudget[budget.id];
    return (
      months?.length === 12 &&
      months.every((value) => value !== null) &&
      Math.round(months.reduce<number>((sum, value) => sum + (value ?? 0), 0) * 100) ===
        Math.round(Number(budget.amount) * 100)
    );
  };
  const periodMonths =
    reportPeriod === "year"
      ? [1, 12]
      : reportPeriod === "q1"
        ? [1, 3]
        : reportPeriod === "q2"
          ? [4, 6]
          : reportPeriod === "q3"
            ? [7, 9]
            : reportPeriod === "q4"
              ? [10, 12]
              : reportPeriod === "h1"
                ? [1, 6]
                : reportPeriod === "h2"
                  ? [7, 12]
                  : [1, Number(reportPeriod)];
  const rowsForReport = (source: typeof data) =>
    (source?.budgets.filter(
      (budget) =>
        budget.status === "active" &&
        (reportYear === "all" || budget.fiscal_year === Number(reportYear)) &&
        (reportDepartment === "all" || budget.department_id === reportDepartment) &&
        (reportCategory === "all" || budget.category === reportCategory),
    ) ?? []).map((budget) => ({
      budget,
      months: (source?.actualsByBudget[budget.id] ?? []).filter(
        (row) => row.month_number >= periodMonths[0] && row.month_number <= periodMonths[1],
      ),
    }));
  const reportRows = rowsForReport(data);
  const reportSummary = reportRows.map(({ budget, months }) => ({ budget, ...periodTotals(months) }));
  const reportComplete = reportSummary.every((row) => row.plan !== null && row.actual !== null);
  const reportTotal = reportComplete
    ? reportSummary.reduce(
        (sum, row) => ({
          plan: sum.plan + (row.plan ?? 0),
          actual: sum.actual + (row.actual ?? 0),
        }),
        { plan: 0, actual: 0 },
      )
    : null;
  const monthChart = BUDGET_MONTHS.map((label, index) => ({
    label,
    monthNumber: index + 1,
    totals: periodTotals(
      reportRows.flatMap(({ months }) => months.filter((month) => month.month_number === index + 1)),
    ),
    inPeriod: index + 1 >= periodMonths[0] && index + 1 <= periodMonths[1],
  })).filter((month) => month.inPeriod);
  const chartMax = Math.max(1, ...monthChart.flatMap((month) => [month.totals.plan ?? 0, month.totals.actual ?? 0]));
  const varianceReady =
    Boolean(profile?.active) && query.isSuccess && !query.isPaused && !query.isFetching &&
    reportRows.length > 0 && reportComplete;
  const downloadVariance = async () => {
    const scope = varianceScope.current;
    if (!scope || !varianceReady || !data || varianceRequest.current) return;
    if (!onlineManager.isOnline()) {
      setVarianceMessage("Reconnect to verify the latest figures before downloading the variance PDF.");
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    varianceRequest.current = controller;
    setPreparingVariance(true);
    setVarianceMessage("");
    const deadline = setTimeout(() => controller.abort(), 15_000);
    const abort = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("Variance export stopped")), { once: true });
    });
    try {
      // The export must not join a screen fetch that started before the click.
      const fresh = await Promise.race([readBudgetData(signal), abort]);
      if (varianceScope.current !== scope || signal.aborted) return;
      if (!onlineManager.isOnline() || fresh.userId !== data.userId) {
        throw new Error("Variance totals could not be verified");
      }
      const rows = rowsForReport(fresh);
      const revisions = (list: typeof reportRows) =>
        list.map(({ budget }) => JSON.stringify([budget.id, budget.revision])).sort().join("|");
      if (revisions(rows) !== revisions(reportRows)) {
        setVarianceMessage("The active budgets changed. Review the refreshed report before downloading again.");
        void query.refetch();
        return;
      }
      if (!rows.length || rows.some(({ months }) => {
        const totals = periodTotals(months);
        return months.length !== periodMonths[1] - periodMonths[0] + 1 || totals.plan === null || totals.actual === null;
      })) throw new Error("Variance totals are incomplete");
      const [{ buildFinanceBudgetVariancePdf }, auth] = await Promise.race([
        Promise.all([import("./approval-documents"), requireSupabase().auth.getUser()]),
        abort,
      ]);
      if (varianceScope.current !== scope || signal.aborted) return;
      if (!onlineManager.isOnline() || auth.error || auth.data.user?.id !== fresh.userId) {
        throw new Error("Connection or account changed before export");
      }
      const freshDepartmentName = (id: string) => fresh.departments.find((d) => d.id === id)?.name ?? "Department";
      buildFinanceBudgetVariancePdf({
        period: reportPeriod,
        monthStart: periodMonths[0],
        monthEnd: periodMonths[1],
        year: reportYear,
        department: reportDepartment === "all" ? "All departments" : freshDepartmentName(reportDepartment),
        category: reportCategory === "all" ? "All categories" : reportCategory,
        rows: rows.map(({ budget, months }) => ({
          department: freshDepartmentName(budget.department_id),
          category: budget.category,
          fiscalYear: budget.fiscal_year,
          revision: budget.revision,
          months,
        })),
      }).save(`Palmstead-budget-variance-${reportYear}-${reportPeriod}.pdf`);
    } catch {
      if (varianceScope.current === scope) setVarianceMessage("Could not verify the latest variance figures. No PDF was saved. Please try again.");
    } finally {
      clearTimeout(deadline);
      varianceRequest.current = null;
      if (varianceScope.current) setPreparingVariance(false);
    }
  };
  const downloadBudget = async (budget: Budget) => {
    try {
      const { buildFinanceBudgetPdf } = await import("./approval-documents");
      buildFinanceBudgetPdf({
        ...budget,
        department: departmentName(budget.department_id),
        committed: canShowCommitment(budget) ? committed(budget) : null,
        verifiedExpense: canShowExpense(budget) ? verifiedExpense(budget) : null,
        expenseIssue: hasUnreconciledExpense(budget),
        monthlyPlan: data?.monthsByBudget[budget.id] ?? null,
      }).save(`Palmstead-budget-${budget.fiscal_year}-${budget.id.slice(0, 8)}.pdf`);
    } catch {
      setMessage("Could not prepare the budget PDF. Please try again.");
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle>Department budgets</CardTitle>
          <CardDescription>
            Annual approved plans, request commitments and receipt-backed staff expenses. Expenses are shown separately
            because they can settle a commitment; they are not subtracted again from the uncommitted plan. Vendor,
            transport and payroll spending are not included here. These figures are not bank balances.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {query.isLoading && <p className="text-sm text-muted-foreground">Loading budgets…</p>}
          {query.isError && (
            <p role="alert" className="text-sm text-destructive">
              {query.error.message}
            </p>
          )}
          {message && (
            <p role="status" className="text-sm">
              {message}
            </p>
          )}
          {manager && !query.isError && (
            <form
              className="grid gap-3 rounded-lg border p-4 md:grid-cols-2 xl:grid-cols-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (mutation.isPending || !manager || query.isError || !departmentId ||
                    !validAmount(amount) || reason.trim().length < 3 || !createDistributionValid) return;
                // Read the Ghana clock now, even if this was a sleeping tab and
                // its last rendered default still shows December.
                const selected = resolveBudgetYear(yearChoice);
                if (selected.status === "confirm") {
                  setYearReviewRequested(true);
                  return;
                }
                if (selected.status !== "ready") return;
                mutation.mutate({ kind: "create", fiscalYear: selected.year });
              }}
            >
              <div className="flex flex-col gap-1">
                <Label htmlFor="budget-department">Department</Label>
                <select
                  id="budget-department"
                  required
                  value={departmentId}
                  onChange={(event) => {
                    freezeDefaultYear(event.target.value);
                    setDepartmentId(event.target.value);
                  }}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="">Choose department</option>
                  {data?.departments
                    .filter((d) => d.active)
                    .map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="budget-year">Year</Label>
                <Input
                  id="budget-year"
                  type="number"
                  min="2020"
                  max="2100"
                  value={year}
                  onChange={(event) => chooseYear(event.target.value)}
                  required
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="budget-category">Category</Label>
                <Input
                  id="budget-category"
                  value={category}
                  onChange={(event) => {
                    freezeDefaultYear(event.target.value);
                    setCategory(event.target.value);
                  }}
                  minLength={2}
                  maxLength={80}
                  required
                  placeholder="e.g. Operations"
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="budget-amount">Approved amount (GHS)</Label>
                <Input
                  id="budget-amount"
                  inputMode="decimal"
                  value={amount}
                  onChange={(event) => {
                    freezeDefaultYear(event.target.value);
                    setAmount(event.target.value);
                  }}
                  required
                />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="budget-reason">Reason or revision note</Label>
                <Input
                  id="budget-reason"
                  value={reason}
                  onChange={(event) => {
                    freezeDefaultYear(event.target.value);
                    setReason(event.target.value);
                  }}
                  minLength={3}
                  maxLength={500}
                  required
                />
              </div>
              <Button
                type="button"
                variant="outline"
                className="md:col-span-2 xl:col-span-5 xl:justify-self-start"
                aria-expanded={showCreateMonths}
                onClick={() => setShowCreateMonths((current) => !current)}
              >
                {showCreateMonths ? "Hide monthly plan" : "Set monthly plan · required"}
              </Button>
              {showCreateMonths && (
                <fieldset className="min-w-0 rounded-md border p-3 md:col-span-2 xl:col-span-5">
                  <legend className="px-1 text-sm font-medium">Monthly plan</legend>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="text-muted-foreground">
                      Enter each month, or explicitly spread the annual amount evenly.
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!validAmount(amount)}
                      onClick={() => {
                        const months = evenBudgetMonths(amount);
                        if (months) freezeDefaultYear(amount);
                        setCreateMonths(months ?? Array(12).fill(""));
                      }}
                    >
                      Spread evenly
                    </Button>
                  </div>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                    {BUDGET_MONTHS.map((month, index) => (
                      <div className="flex flex-col gap-1" key={month}>
                        <Label htmlFor={`create-budget-month-${index}`}>{month} · GHS</Label>
                        <Input
                          id={`create-budget-month-${index}`}
                          inputMode="decimal"
                          value={createMonths[index]}
                          onChange={(event) => {
                            const monthAmount = event.target.value;
                            freezeDefaultYear(monthAmount);
                            setCreateMonths((current) =>
                              current.map((value, i) => (i === index ? monthAmount : value)),
                            );
                          }}
                          required
                          aria-invalid={createMonths[index] !== "" && amountToCents(createMonths[index]) === null}
                        />
                      </div>
                    ))}
                  </div>
                  <p className="mt-3 text-sm tabular-nums" role="status">
                    Monthly total: {createTotal === null ? "Complete all twelve amounts" : money(createTotal / 100)}
                    {annualCents !== null && createTotal !== null && createTotal !== annualCents
                      ? ` · ${money(Math.abs(annualCents - createTotal) / 100)} ${createTotal < annualCents ? "to allocate" : "over plan"}`
                      : ""}
                  </p>
                </fieldset>
              )}
              {needsYearReview && (
                <section aria-label="Confirm fiscal year" className="space-y-2 rounded-md border p-3 md:col-span-2 xl:col-span-5">
                  <p role="status" className="text-sm">
                    The year changed in Ghana while this form was open. Choose a year for this draft. Your entries stay unchanged.
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => chooseYear(year)}>
                      Keep {year}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="min-h-11"
                      onClick={() => chooseYear(reviewYear)}
                    >
                      Use {reviewYear}
                    </Button>
                  </div>
                </section>
              )}
              <Button
                type="submit"
                className="md:col-span-2 xl:col-span-5 xl:justify-self-start"
                disabled={
                  mutation.isPending ||
                  needsYearReview ||
                  !departmentId ||
                  !validAmount(amount) ||
                  reason.trim().length < 3 ||
                  !createDistributionValid
                }
              >
                Create draft budget
              </Button>
            </form>
          )}
          <div className="min-w-0 overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[900px] text-left text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="p-3">Department / category</th>
                  <th className="p-3">Year / revision</th>
                  <th className="p-3 text-right">Plan</th>
                  <th className="p-3 text-right">Committed</th>
                  <th className="p-3 text-right">Receipt-backed expense</th>
                  <th className="p-3 text-right">Uncommitted</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody>
                {data?.budgets.map((b) => {
                  const reserved = b.status === "active" ? committed(b) : 0;
                  return (
                    <tr key={b.id} className="border-t">
                      <td className="p-3 font-medium">
                        {departmentName(b.department_id)}
                        <span className="block font-normal text-muted-foreground">{b.category}</span>
                      </td>
                      <td className="p-3">
                        {b.fiscal_year} · v{b.revision}
                      </td>
                      <td className="p-3 text-right tabular-nums">{money(Number(b.amount))}</td>
                      <td className="p-3 text-right tabular-nums">{canShowCommitment(b) ? money(reserved) : "—"}</td>
                      <td className="p-3 text-right tabular-nums">{expenseLabel(b)}</td>
                      <td className="p-3 text-right tabular-nums">
                        {canShowCommitment(b) ? money(Number(b.amount) - reserved) : "—"}
                      </td>
                      <td className="p-3 capitalize">{b.status}</td>
                      <td className="p-3">
                        <div className="flex flex-wrap gap-2">
                          {b.status === "draft" && manager ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={mutation.isPending}
                              onClick={() => {
                                setEditingBudgetId(b.id);
                                setEditMonths(
                                  (data.monthsByBudget[b.id] ?? Array(12).fill(null)).map((value) =>
                                    value === null ? "" : Number(value).toFixed(2),
                                  ),
                                );
                              }}
                            >
                              Edit months
                            </Button>
                          ) : null}
                          {b.status === "draft" && data.canActivate && b.created_by !== data.userId ? (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={mutation.isPending || !hasCompleteDistribution(b)}
                              onClick={() => mutation.mutate({ kind: "activate", id: b.id })}
                            >
                              Activate
                            </Button>
                          ) : null}
                          <Button size="sm" variant="outline" onClick={() => downloadBudget(b)}>
                            PDF
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!query.isLoading && !query.isError && !data?.budgets.length && (
              <p className="p-5 text-sm text-muted-foreground">
                No budgets yet. Management can create a draft after setting up departments; a separate Head of Finance
                activates it.
              </p>
            )}
          </div>
          {manager && editingBudget && editingBudget.status === "draft" && (
            <form
              className="flex flex-col gap-3 rounded-lg border p-4"
              onSubmit={(event) => {
                event.preventDefault();
                mutation.mutate({ kind: "distribute", id: editingBudget.id });
              }}
            >
              <div>
                <h3 className="font-medium">
                  Edit monthly plan · {departmentName(editingBudget.department_id)} / {editingBudget.category}
                </h3>
                <p className="text-sm text-muted-foreground">
                  Annual amount {money(Number(editingBudget.amount))}. Only the draft distribution can change.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {BUDGET_MONTHS.map((month, index) => (
                  <div className="flex flex-col gap-1" key={month}>
                    <Label htmlFor={`edit-budget-month-${index}`}>{month} · GHS</Label>
                    <Input
                      id={`edit-budget-month-${index}`}
                      inputMode="decimal"
                      value={editMonths[index]}
                      onChange={(event) =>
                        setEditMonths((current) =>
                          current.map((value, i) => (i === index ? event.target.value : value)),
                        )
                      }
                      required
                      aria-invalid={editMonths[index] !== "" && amountToCents(editMonths[index]) === null}
                    />
                  </div>
                ))}
              </div>
              <p className="text-sm tabular-nums" role="status">
                Monthly total: {editingTotal === null ? "Complete all twelve amounts" : money(editingTotal / 100)}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={mutation.isPending || editingTotal !== editingCents}>
                  Save monthly plan
                </Button>
                <Button type="button" variant="outline" onClick={() => setEditingBudgetId(null)}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
      {data && !query.isError && (manager || data.canActivate) && (
        <BudgetCoverageExceptions key={data.userId} viewerId={data.userId} financeHead={data.canActivate} departments={data.departments} />
      )}
      <Card>
        <CardHeader>
          <CardTitle>Plan vs posted expense</CardTitle>
          <CardDescription>
            Monthly staff receipt retirements and classified vendor bills, dated by expense or invoice date. Vendor
            payments are not counted again. Transport, payroll and bills without a matching active budget are excluded,
            whether classified or not. A posting mismatch hides the affected amount. Positive variance means under plan.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="space-y-1 text-sm">
              Year
              <select
                className="h-9 w-full rounded-md border bg-background px-2"
                value={reportYear}
                onChange={(e) => setReportYear(e.target.value)}
              >
                <option value="all">All years</option>
                {[...new Set(data?.budgets.map((b) => b.fiscal_year) ?? [])]
                  .sort((a, b) => b - a)
                  .map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              Department
              <select
                className="h-9 w-full rounded-md border bg-background px-2"
                value={reportDepartment}
                onChange={(e) => setReportDepartment(e.target.value)}
              >
                <option value="all">All departments</option>
                {data?.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              Category
              <select
                className="h-9 w-full rounded-md border bg-background px-2"
                value={reportCategory}
                onChange={(e) => setReportCategory(e.target.value)}
              >
                <option value="all">All categories</option>
                {[...new Set(data?.budgets.map((b) => b.category) ?? [])].sort().map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              Period
              <select
                className="h-9 w-full rounded-md border bg-background px-2"
                value={reportPeriod}
                onChange={(e) => setReportPeriod(e.target.value)}
              >
                <option value="year">Full year</option>
                <option value="h1">January – June</option>
                <option value="h2">July – December</option>
                {[
                  ["q1", "Jan – Mar"],
                  ["q2", "Apr – Jun"],
                  ["q3", "Jul – Sep"],
                  ["q4", "Oct – Dec"],
                ].map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
                <optgroup label="Cumulative from January">
                  {BUDGET_MONTHS.map((month, i) => (
                    <option key={month} value={i + 1}>
                      {i === 0 ? month : `Jan–${month}`}
                    </option>
                  ))}
                </optgroup>
              </select>
            </label>
            <Button
              type="button"
              variant="outline"
              className="self-end"
              disabled={!varianceReady || preparingVariance}
              onClick={downloadVariance}
            >
              {preparingVariance ? "Verifying figures…" : "Download filtered PDF"}
            </Button>
          </div>
          {varianceMessage && <p role="status" className="text-sm">{varianceMessage}</p>}
          {query.isLoading && <p className="text-sm text-muted-foreground">Loading monthly actuals…</p>}
          {query.isError && (
            <p role="alert" className="text-sm text-destructive">
              {query.error.message}
            </p>
          )}
          <p className="text-sm text-muted-foreground" role="status">
            <span className="font-medium text-foreground">Reporting period:</span> {formatVariancePeriodScope(periodMonths, reportYear)}.
          </p>
          {!query.isLoading && !query.isError && !reportRows.length && (
            <p className="text-sm text-muted-foreground">No active budgets match these filters.</p>
          )}
          {!!reportRows.length && (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Period plan</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {reportTotal ? money(reportTotal.plan) : "Needs review"}
                  </p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Posted actual</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {reportTotal ? money(reportTotal.actual) : "Needs review"}
                  </p>
                </div>
                <div className="rounded-lg border p-3">
                  <p className="text-xs text-muted-foreground">Plan less actual</p>
                  <p className="text-lg font-semibold tabular-nums">
                    {reportTotal ? money(reportTotal.plan - reportTotal.actual) : "Needs review"}
                  </p>
                </div>
              </div>
              <div className="rounded-lg border p-4" role="group" aria-label="Monthly plan and posted expense comparison">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
                  <span>{reportYear === "all" ? "Monthly totals across fiscal years" : "Monthly trend"}</span>
                  <span className="text-xs font-normal text-muted-foreground">
                    <span className="text-sky-600">■</span> Plan &nbsp; <span className="text-amber-600">■</span> Posted
                    actual
                  </span>
                </div>
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {monthChart.map(({ label, monthNumber, totals }) => (
                    <div key={label} className="rounded-md bg-muted/30 p-2">
                      <div className="mb-1 flex justify-between gap-2 text-xs">
                        <Button
                          type="button"
                          variant="link"
                          size="sm"
                          className="h-auto p-0 text-xs"
                          onClick={() => setReportPeriod(String(monthNumber))}
                          aria-label={`Filter budget report to ${label}`}
                        >
                          {label}
                        </Button>
                        <span className="tabular-nums">
                          {totals.actual === null ? "Needs review" : money(totals.actual)}
                        </span>
                      </div>
                      <div
                        className="space-y-1"
                        role="img"
                        aria-label={`${label}: plan ${totals.plan === null ? "needs review" : money(totals.plan)}, actual ${totals.actual === null ? "needs review" : money(totals.actual)}`}
                      >
                        <div className="h-2 rounded bg-muted">
                          <div
                            className="h-2 rounded bg-sky-600"
                            style={{ width: `${Math.max(0, ((totals.plan ?? 0) / chartMax) * 100)}%` }}
                          />
                        </div>
                        <div className="h-2 rounded bg-muted">
                          <div
                            className="h-2 rounded bg-amber-500"
                            style={{ width: `${Math.max(0, ((totals.actual ?? 0) / chartMax) * 100)}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="p-3">Department / category</th>
                      <th className="p-3">Year</th>
                      <th className="p-3 text-right">Plan</th>
                      <th className="p-3 text-right">Staff</th>
                      <th className="p-3 text-right">Vendor</th>
                      <th className="p-3 text-right">Actual</th>
                      <th className="p-3 text-right">Variance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {reportSummary.map(({ budget, plan, staff, vendor, actual, variance }) => (
                      <tr key={budget.id} className="border-t">
                        <td className="p-3">
                          {departmentName(budget.department_id)}
                          <span className="block text-muted-foreground">
                            {budget.category} · v{budget.revision}
                          </span>
                        </td>
                        <td className="p-3">{budget.fiscal_year}</td>
                        <td className="p-3 text-right tabular-nums">{plan === null ? "Needs review" : money(plan)}</td>
                        {([["staff", staff], ["vendor", vendor], ["all", actual]] as const).map(([sourceKind, value]) => (
                          <td key={sourceKind} className="p-3 text-right">
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              className="h-auto p-0 font-normal tabular-nums"
                              aria-label={`View ${sourceKind === "all" ? "all" : sourceKind} source documents for ${departmentName(budget.department_id)} ${budget.category}`}
                              onClick={() => setDrill({ budget, sourceKind })}
                            >
                              {value === null ? "Needs review" : money(value)}
                            </Button>
                          </td>
                        ))}
                        <td className="p-3 text-right tabular-nums">{variance === null ? "Needs review" : money(variance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </CardContent>
      </Card>
      {drill && (
        <BudgetExpenseDrill
          key={`${drill.budget.id}-${drill.sourceKind}-${periodMonths.join("-")}`}
          budgetId={drill.budget.id}
          label={`${departmentName(drill.budget.department_id)} / ${drill.budget.category}`}
          year={drill.budget.fiscal_year}
          fromMonth={periodMonths[0]}
          toMonth={periodMonths[1]}
          sourceKind={drill.sourceKind}
          onClose={() => setDrill(null)}
        />
      )}
    </div>
  );
}


