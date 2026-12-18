"use client";

import { useState } from "react";

import { useQuery } from "@tanstack/react-query";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSupabase } from "@/lib/supabase.client";

import { VendorBudgetClassification } from "./vendor-budget-classification";

type UnclassifiedBill = {
  id: string;
  invoice_number: string;
  vendor_name_snapshot: string | null;
  invoice_date: string;
  category: string;
  amount: number;
};

async function allRows<T>(
  table: "finance_vendor_bills" | "finance_vendor_budget_classifications",
  columns: string,
  approvedOnly: boolean,
): Promise<T[]> {
  const sb = requireSupabase();
  const rows: T[] = [];
  let expected: number | null = null;
  for (let start = 0; start < 10000; start += 500) {
    let query = sb
      .from(table)
      .select(columns, { count: start === 0 ? "exact" : undefined })
      .range(start, start + 499);
    if (approvedOnly) query = query.eq("status", "approved");
    const result = await query.order(table === "finance_vendor_bills" ? "id" : "bill_id");
    if (result.error || !Array.isArray(result.data)) throw new Error("Could not verify vendor expense coverage.");
    if (start === 0) expected = result.count;
    if (expected === null || rows.length + result.data.length > expected)
      throw new Error("The vendor expense register is incomplete. Refresh before using it.");
    rows.push(...(result.data as T[]));
    if (rows.length === expected) return rows;
    if (result.data.length !== 500) throw new Error("The vendor expense register was truncated.");
  }
  throw new Error("The vendor expense register is too large for this screen.");
}

const money = (value: number) => new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(value);

export function BudgetCoverageExceptions({ financeHead }: { financeHead: boolean }) {
  const [year, setYear] = useState("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["finance-budget-coverage-exceptions"],
    queryFn: async () => {
      const sb = requireSupabase();
      const auth = await sb.auth.getUser();
      if (auth.error || !auth.data.user) throw new Error("Your session has expired. Please sign in again.");
      const [bills, classifications] = await Promise.all([
        allRows<UnclassifiedBill>(
          "finance_vendor_bills",
          "id,invoice_number,vendor_name_snapshot,invoice_date,category,amount",
          true,
        ),
        allRows<{ bill_id: string }>("finance_vendor_budget_classifications", "bill_id", false),
      ]);
      const assigned = new Set(classifications.map((item) => item.bill_id));
      const seen = new Set<string>();
      return bills.filter((bill) => {
        if (
          !bill.id ||
          seen.has(bill.id) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(bill.invoice_date) ||
          !Number.isFinite(Number(bill.amount)) ||
          Number(bill.amount) <= 0
        ) {
          throw new Error("The vendor bill register contains an invalid row.");
        }
        seen.add(bill.id);
        return !assigned.has(bill.id);
      });
    },
  });
  const bills = query.data?.filter((bill) => year === "all" || bill.invoice_date.slice(0, 4) === year) ?? [];
  const total = bills.reduce((sum, bill) => sum + Number(bill.amount), 0);
  const years = [...new Set(query.data?.map((bill) => bill.invoice_date.slice(0, 4)) ?? [])].sort().reverse();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Expenses awaiting budget classification</CardTitle>
        <CardDescription>
          Approved vendor bills without a department assignment are posted expenses, but are excluded from department
          variance until Finance classifies them. This queue is a coverage check, not an extra charge to a vault.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <label className="flex max-w-xs flex-col gap-1 text-sm">
          Invoice year
          <select
            value={year}
            onChange={(event) => setYear(event.target.value)}
            className="h-9 rounded-md border bg-background px-2"
          >
            <option value="all">All years</option>
            {years.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </label>
        {query.isLoading && <p className="text-sm text-muted-foreground">Checking approved bills…</p>}
        {query.isError && (
          <p role="alert" className="text-sm text-destructive">
            {query.error.message}
          </p>
        )}
        {query.data && (
          <>
            <p className="text-sm font-medium tabular-nums">
              {bills.length} bill{bills.length === 1 ? "" : "s"} · {money(total)} awaiting classification
            </p>
            {!bills.length && (
              <p className="text-sm text-muted-foreground">
                No approved vendor bills need classification for this year.
              </p>
            )}
            {bills.map((bill) => (
              <div key={bill.id} className="rounded-lg border p-3">
                <button
                  type="button"
                  className="flex w-full flex-wrap justify-between gap-2 text-left"
                  aria-expanded={openId === bill.id}
                  onClick={() => setOpenId(openId === bill.id ? null : bill.id)}
                >
                  <span>
                    <strong>
                      {bill.vendor_name_snapshot || "Vendor"} · {bill.invoice_number}
                    </strong>
                    <span className="block text-sm text-muted-foreground">
                      {bill.invoice_date} · {bill.category}
                    </span>
                  </span>
                  <span className="font-medium tabular-nums">{money(Number(bill.amount))}</span>
                </button>
                {openId === bill.id && (
                  <div className="mt-3">
                    <VendorBudgetClassification billId={bill.id} financeHead={financeHead} />
                  </div>
                )}
              </div>
            ))}
          </>
        )}
      </CardContent>
    </Card>
  );
}

