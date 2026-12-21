"use client";

import { useEffect, useRef, useState } from "react";

import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

import { type BudgetExpenseLine, collectBudgetExpenseRows } from "./finance-budget-source-export";

type SourceKind = "staff" | "vendor" | "all";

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
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const exportRequest = useRef<AbortController | null>(null);
  useEffect(() => () => exportRequest.current?.abort(), []);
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
      return { rows: result.data as BudgetExpenseLine[], count: result.count };
    },
  });
  const count = query.data?.count ?? 0;
  const start = page * pageSize;
  const lastPage = Math.max(0, Math.ceil(count / pageSize) - 1);

  const downloadRegister = async () => {
    if (exportRequest.current || !query.isSuccess || query.isFetching) return;
    const controller = new AbortController();
    exportRequest.current = controller;
    setExporting(true);
    setExportError("");
    try {
      const client = requireSupabase();
      const startingAuth = await client.auth.getUser();
      if (startingAuth.error || !startingAuth.data.user) throw new Error("Your session needs to be refreshed.");
      const readPage = async (from: number, to: number) => {
        const result = await client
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
          .abortSignal(controller.signal)
          .range(from, to);
        if (result.error || result.count === null || !result.data) {
          throw new Error(result.error?.message ?? "The complete source register could not be verified.");
        }
        return { rows: result.data as BudgetExpenseLine[], count: result.count };
      };
      const rows = await collectBudgetExpenseRows(readPage);
      const check = await readPage(0, 0);
      if (
        check.count !== rows.length ||
        (rows.length > 0 &&
          `${check.rows[0]?.source_kind}:${check.rows[0]?.source_id}` !== `${rows[0].source_kind}:${rows[0].source_id}`)
      ) {
        throw new Error("The source register changed during export. Refresh and try again.");
      }
      const endingAuth = await client.auth.getUser();
      if (controller.signal.aborted || endingAuth.error || endingAuth.data.user?.id !== startingAuth.data.user.id) {
        throw new Error("Your session changed during export. No PDF was saved.");
      }
      const { buildFinanceBudgetSourcePdf } = await import("./approval-documents");
      if (controller.signal.aborted) return;
      buildFinanceBudgetSourcePdf({ budgetId, label, year, fromMonth, toMonth, sourceKind, rows }).save(
        `Palmstead-budget-sources-${year}-${fromMonth}-${toMonth}-${sourceKind}.pdf`,
      );
    } catch (error) {
      if (!controller.signal.aborted)
        setExportError(error instanceof Error ? error.message : "The PDF could not be saved.");
    } finally {
      if (exportRequest.current === controller) exportRequest.current = null;
      if (!controller.signal.aborted) setExporting(false);
    }
  };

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
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted-foreground">Current budget and period only · complete register</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!query.isSuccess || query.isFetching || exporting}
            onClick={downloadRegister}
          >
            {exporting ? "Checking all documents…" : "Download source PDF"}
          </Button>
        </div>
        {exportError && (
          <p role="alert" className="text-sm text-destructive">
            {exportError}
          </p>
        )}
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
