import { amountToCents } from "@/lib/finance/budget-months";
import { requireSupabase } from "@/lib/supabase.client";
import { readCompleteRows } from "@/webnext/shared/lib/scopedEngagementRead";

export type CoverageBill = {
  id: string;
  invoice_number: string;
  vendor_name_snapshot: string | null;
  invoice_date: string;
  category: string;
  amount: number | string;
};
export type CoverageBudget = { id: string; department_id: string; fiscal_year: number; category: string };
type Assigned = { id: string; department_id: string };
type CoveredBill = CoverageBill & {
  coverage: "unclassified" | "no-match" | "unverified";
  amountCents: number;
  departmentId: string | null;
};

export function coverageYear(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const day = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date ? Number(date.slice(0, 4)) : null;
}

// SQL matches lower(btrim(category)). Match the portable ASCII subset exactly
// (btrim strips spaces, not all JS whitespace); do not guess a locale's Unicode fold.
function categoryKey(category: string): string | null {
  const trimmed = category.replace(/^ +| +$/g, "");
  return /^[\x20-\x7e]+$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function activeCoverage(
  budgets: readonly CoverageBudget[],
  departmentId: string,
  year: number,
  category: string,
): "matched" | "no-match" | "unverified" {
  const key = categoryKey(category);
  const scoped = budgets.filter((b) => b.department_id === departmentId && b.fiscal_year === year);
  const matches = scoped.filter((b) => key === null
    ? b.category.replace(/^ +| +$/g, "") === category.replace(/^ +| +$/g, "")
    : categoryKey(b.category) === key);
  if (matches.length === 1) return "matched";
  if (matches.length > 1 || key === null || scoped.some((b) => categoryKey(b.category) === null)) return "unverified";
  return "no-match";
}

export function coverageExceptions(
  bills: readonly CoverageBill[], assignments: readonly Assigned[], budgets: readonly CoverageBudget[],
): CoveredBill[] {
  const assigned = new Map(assignments.map((a) => [a.id, a.department_id]));
  const result: CoveredBill[] = [];
  for (const bill of bills) {
    const year = coverageYear(bill.invoice_date);
    const cents = amountToCents(String(bill.amount));
    if (year === null || cents === null || cents <= 0) throw new Error("An approved bill could not be verified.");
    const departmentId = assigned.get(bill.id) ?? null;
    const coverage = departmentId ? activeCoverage(budgets, departmentId, year, bill.category) : "unclassified";
    if (coverage !== "matched") result.push({ ...bill, coverage, departmentId, amountCents: cents });
  }
  return result;
}

export async function verifyBudgetCoverageScope(viewerId: string) {
  const sb = requireSupabase();
  const [auth, treasury, budget] = await Promise.all([
    sb.auth.getUser(),
    sb.rpc("finance_can_view_treasury"),
    // A null department can only be approved by a currently active Manager or Finance Head.
    sb.rpc("finance_can_review_request", { p_department_id: null }),
  ]);
  if (!viewerId || auth.error || auth.data.user?.id !== viewerId || treasury.error || budget.error ||
      treasury.data !== true || budget.data !== true) {
    throw new Error("Finance coverage cannot be verified for this account.");
  }
  return sb;
}

export function fetchCoverageBudgets(
  sb: ReturnType<typeof requireSupabase>, signal: AbortSignal, departmentId?: string, year?: number,
) {
  return readCompleteRows<CoverageBudget>(async (offset, limit) => {
    let query = sb.from("finance_budgets").select("id,department_id,fiscal_year,category", { count: "exact" })
      .eq("status", "active");
    if (departmentId) query = query.eq("department_id", departmentId);
    if (year !== undefined) query = query.eq("fiscal_year", year);
    const {data, count, error} = await query.order("id").range(offset, offset+limit-1).abortSignal(signal);
    if (error || !Array.isArray(data)) throw new Error("Active budget coverage could not be verified.");
    return { rows: data, total: count };
  }, (b) => !!b.department_id && typeof b.category === "string" && Number.isSafeInteger(b.fiscal_year) &&
    (!departmentId || b.department_id === departmentId) && (year === undefined || b.fiscal_year === year));
}

export async function loadVendorBudgetCoverage(viewerId: string, signal: AbortSignal) {
  const sb = await verifyBudgetCoverageScope(viewerId);
  const [bills, assignments, budgets] = await Promise.all([
    readCompleteRows<CoverageBill>(async (offset, limit) => {
      const {data,count,error} = await sb.from("finance_vendor_bills")
        .select("id,invoice_number,vendor_name_snapshot,invoice_date,category,amount", { count: "exact" })
        .eq("status","approved").order("id").range(offset,offset+limit-1).abortSignal(signal);
      if (error || !Array.isArray(data)) throw new Error("Approved vendor bills could not be verified.");
      return { rows:data, total:count };
    }, (bill) => coverageYear(bill.invoice_date) !== null && typeof bill.category === "string"),
    readCompleteRows<Assigned>(async (offset, limit) => {
      const {data,count,error} = await sb.from("finance_vendor_budget_classifications")
        .select("bill_id,department_id", { count: "exact" })
        .order("bill_id").range(offset,offset+limit-1).abortSignal(signal);
      if (error || !Array.isArray(data)) throw new Error("Department classifications could not be verified.");
      return { rows:data.map((row) => ({ id:row.bill_id, department_id:row.department_id })), total:count };
    }, (a) => !!a.department_id),
    fetchCoverageBudgets(sb, signal),
  ]);
  await verifyBudgetCoverageScope(viewerId);
  return coverageExceptions(bills, assignments, budgets);
}

export async function checkProposedVendorCoverage(
  viewerId: string, departmentId: string, invoiceDate: string, category: string, signal: AbortSignal,
) {
  const year = coverageYear(invoiceDate);
  if (year === null) return "unverified" as const;
  const sb = await verifyBudgetCoverageScope(viewerId);
  const budgets = await fetchCoverageBudgets(sb, signal, departmentId, year);
  await verifyBudgetCoverageScope(viewerId);
  return activeCoverage(budgets, departmentId, year, category);
}
