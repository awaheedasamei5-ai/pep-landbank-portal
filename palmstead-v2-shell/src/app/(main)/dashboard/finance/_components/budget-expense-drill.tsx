"use client";

import { useState } from "react";

import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

type SourceKind = "staff" | "vendor" | "all";
type ExpenseLine = {
  source_kind: "staff" | "vendor";
  source_id: string;
  expense_date: string;
  source_label: string;
  source_reference: string | null;
  amount: number;
  reconciled: boolean;
};

const pageSize = 50;
const money = (amount: number) => new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(amount);

export function BudgetExpenseDrill({
  budgetId,
  label,
  year,
  fromMonth,
  toMonth,
  sourceKind,
  onClose,
}: {
  budgetId: string;
  label: string;
  year: number;
  fromMonth: number;
  toMonth: number;
  sourceKind: SourceKind;
  onClose: () => void;
}) {
  const profile = useAuthStore((state) => state.profile);
  const [page, setPage] = useState(0);
  const query = useQuery({
    queryKey: ["finance-budget-expense-drill", profile?.key, budgetId, fromMonth, toMonth, sourceKind, page],
    enabled: Boolean(profile?.key && profile.active),
    queryFn: async () => {
      const result = await requireSupabase()
        .rpc(
          "finance_budget_expense_drill",
          {
            p_budget_id: budgetId,
            p_from_month: fromMonth,
            p_to_month: toMonth,
            p_source_kind: sourceKind,
          },
          { count: "exact" },
        )
        .range(page * pageSize, (page + 1) * pageSize - 1);
      if (result.error) throw new Error(result.error.message);
      if (result.count === null || !result.data || result.data.length > pageSize) {
        throw new Error("The source register could not be verified. Refresh before using these figures.");
      }
      return { rows: result.data as ExpenseLine[], count: result.count };
    },
  });
  const count = query.data?.count ?? 0;
  const start = page * pageSize;
  const lastPage = Math.max(0, Math.ceil(count / pageSize) - 1);

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-h-[90vh] max-w-[calc(100%-1rem)] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>
            {sourceKind === "staff" ? "Staff receipts" : sourceKind === "vendor" ? "Vendor bills" : "Posted expenses"}
          </DialogTitle>
          <DialogDescription>
            {label} · {year} · months {fromMonth}–{toMonth}. These source documents make up the selected posted-expense
            figure. A posting marked for review is withheld from the reported total.
          </DialogDescription>
        </DialogHeader>
        {query.isPending && <p className="text-sm text-muted-foreground">Loading source documents…</p>}
        {query.isError && (
          <p role="alert" className="text-sm text-destructive">
            {query.error.message}
          </p>
        )}
        {query.isSuccess && (
          <>
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {count === 0
                ? "No source documents in this period."
                : `Showing ${start + 1}–${start + query.data.rows.length} of ${count} documents`}
            </p>
            {count > 0 && (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead className="bg-muted/50">
                    <tr>
                      <th className="p-3">Expense date</th>
                      <th className="p-3">Source</th>
                      <th className="p-3">Merchant / vendor</th>
                      <th className="p-3">Reference</th>
                      <th className="p-3 text-right">Amount</th>
                      <th className="p-3">Posting</th>
                    </tr>
                  </thead>
                  <tbody>
                    {query.data.rows.map((row) => (
                      <tr key={`${row.source_kind}-${row.source_id}`} className="border-t">
                        <td className="p-3 whitespace-nowrap">{row.expense_date}</td>
                        <td className="p-3">{row.source_kind === "staff" ? "Staff receipt" : "Vendor bill"}</td>
                        <td className="p-3">{row.source_label || "—"}</td>
                        <td className="p-3 break-all">
                          {row.source_reference || "—"}
                          <span className="block text-xs text-muted-foreground">ID: {row.source_id}</span>
                        </td>
                        <td className="p-3 text-right tabular-nums">{money(Number(row.amount))}</td>
                        <td className="p-3">{row.reconciled ? "Verified" : "Needs review"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {count > pageSize && (
              <div className="flex items-center justify-end gap-2">
                <Button type="button" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <span className="text-sm">
                  Page {page + 1} of {lastPage + 1}
                </span>
                <Button type="button" variant="outline" disabled={page >= lastPage} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

