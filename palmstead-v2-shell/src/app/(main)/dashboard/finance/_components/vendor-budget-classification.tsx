"use client";

import { useState } from "react";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { requireSupabase } from "@/lib/supabase.client";
import { checkProposedVendorCoverage } from "./finance-vendor-budget-coverage";

type Department = { id: string; name: string; active: boolean };
type Classification = {
  bill_id: string;
  department_id: string;
  classified_at: string;
  classified_by: string;
  note: string;
};

export function VendorBudgetClassification({ billId, financeHead, viewerId, invoiceDate, category }: {
  billId: string; financeHead: boolean; viewerId: string; invoiceDate: string; category: string;
}) {
  const qc = useQueryClient();
  const [departmentId, setDepartmentId] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const query = useQuery({
    queryKey: ["finance-vendor-budget-classification", billId, viewerId],
    queryFn: async () => {
      const sb = requireSupabase();
      const [classification, departments] = await Promise.all([
        sb
          .from("finance_vendor_budget_classifications")
          .select("bill_id,department_id,classified_at,classified_by,note")
          .eq("bill_id", billId)
          .maybeSingle(),
        sb.from("finance_departments").select("id,name,active", { count: "exact" }).eq("active", true).order("name"),
      ]);
      if (classification.error) throw classification.error;
      if (departments.error) throw departments.error;
      if (departments.count === null || departments.count !== (departments.data?.length ?? 0))
        throw new Error("The department list is incomplete. Refresh before classifying this bill.");
      return {
        classification: classification.data as Classification | null,
        departments: (departments.data ?? []) as Department[],
      };
    },
  });
  const assigned = query.data?.classification;
  const selected = query.data?.departments.find((item) => item.id === departmentId);
  const coverage = useQuery({
    queryKey: ["finance-vendor-budget-hint", viewerId, billId, departmentId, invoiceDate, category],
    enabled: financeHead && !!viewerId && !!selected && query.isSuccess && !assigned,
    staleTime: 0,
    retry: false,
    queryFn: ({ signal }) => checkProposedVendorCoverage(viewerId,departmentId,invoiceDate,category,signal),
  });
  const mutation = useMutation({
    mutationFn: async () => {
      const { error } = await requireSupabase().rpc("finance_classify_vendor_bill", {
        p_bill_id: billId,
        p_department_id: departmentId,
        p_note: note.trim(),
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["finance-vendor-budget-classification", billId] }),
        qc.invalidateQueries({ queryKey: ["finance-budgets"] }),
        qc.invalidateQueries({ queryKey: ["finance-budget-coverage-exceptions"] }),
        qc.invalidateQueries({ queryKey: ["finance-vendor-budget-hint", viewerId, billId] }),
      ]);
      setMessage("Expense classified to the department. The bill and its posting remain unchanged.");
      setNote("");
    },
    onError: (error) => setMessage(error instanceof Error ? error.message : "Could not classify this bill."),
  });
  const department = query.data?.departments.find((item) => item.id === assigned?.department_id);
  return (
    <section className="space-y-3 rounded-lg border p-4" aria-label="Budget classification">
      <div>
        <h3 className="font-medium">Department expense classification</h3>
        <p className="text-muted-foreground text-sm">
          This approved bill is an expense at its invoice date. A payment settles the payable and does not create a
          second expense.
        </p>
      </div>
      {query.isLoading && <p className="text-muted-foreground text-sm">Checking classification…</p>}
      {query.isError && (
        <p role="alert" className="text-destructive text-sm">
          {query.error.message}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {assigned ? (
        <div className="rounded-md bg-muted/50 p-3 text-sm">
          <p className="font-medium">{department?.name ?? "Assigned department"}</p>
          <p className="text-muted-foreground">Classified {new Date(assigned.classified_at).toLocaleString()}</p>
          <p className="mt-1 whitespace-pre-wrap break-words">{assigned.note}</p>
        </div>
      ) : query.data ? (
        financeHead ? (
          <form
            className="grid gap-3 sm:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              mutation.mutate();
            }}
          >
            <div>
              <Label htmlFor={`vendor-budget-department-${billId}`}>Department</Label>
              <select
                id={`vendor-budget-department-${billId}`}
                value={departmentId}
                onChange={(event) => setDepartmentId(event.target.value)}
                required
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">Choose a department</option>
                {query.data.departments.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor={`vendor-budget-note-${billId}`}>Reason for classification</Label>
              <textarea
                id={`vendor-budget-note-${billId}`}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                required
                minLength={8}
                maxLength={500}
                rows={2}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
            <div className="sm:col-span-2">
              {selected && (
                <p role="status" className="mb-2 text-sm text-muted-foreground">
                  {coverage.isError || coverage.isPaused || coverage.data === "unverified"
                    ? "Could not verify budget coverage for this choice. The assignment will not change the posting."
                    : coverage.isFetching || coverage.isPending
                      ? "Checking for an active budget match…"
                      : coverage.data === "no-match"
                        ? "No active budget matches this department, invoice year and category. You can still record the assignment without changing the posting."
                        : "An active budget matches this department, invoice year and category."}
                </p>
              )}
              <Button disabled={mutation.isPending || !departmentId || note.trim().length < 8}>
                Classify posted expense
              </Button>
              <p className="mt-2 text-muted-foreground text-xs">
                This assignment is permanent in the audit record. A bill only enters active-budget variance if the budget matches.
              </p>
            </div>
          </form>
        ) : (
          <p className="text-muted-foreground text-sm">Awaiting Finance Head classification.</p>
        )
      ) : null}
    </section>
  );
}


