"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

import { loadVendorBudgetCoverage } from "./finance-vendor-budget-coverage";
import { VendorBudgetClassification } from "./vendor-budget-classification";

const money = (cents: number) => new Intl.NumberFormat("en-GH", { style: "currency", currency: "GHS" }).format(cents / 100);
const groups = [
  { key: "unclassified", title: "Awaiting department classification" },
  { key: "no-match", title: "Classified, no active budget match" },
  { key: "unverified", title: "Budget match could not be verified" },
] as const;

export function BudgetCoverageExceptions({
  financeHead, viewerId, departments,
}: {
  financeHead: boolean;
  viewerId: string;
  departments: readonly { id: string; name: string }[];
}) {
  const [year, setYear] = useState("all");
  const [openId, setOpenId] = useState<string | null>(null);
  const query = useQuery({
    queryKey: ["finance-budget-coverage-exceptions", viewerId],
    enabled: !!viewerId,
    retry: false,
    queryFn: ({ signal }) => loadVendorBudgetCoverage(viewerId, signal),
  });
  const verified = query.isSuccess && !query.isPaused && !query.isFetching ? query.data : undefined;
  const bills = verified?.filter((bill) => year === "all" || bill.invoice_date.startsWith(year + "-")) ?? [];
  const years = [...new Set(query.data?.map((bill) => bill.invoice_date.slice(0, 4)) ?? [])].sort().reverse();
  if (year !== "all" && !years.includes(year)) years.unshift(year);
  const names = new Map(departments.map((d) => [d.id, d.name]));

  return (
    <Card>
      <CardHeader>
        <CardTitle>Vendor expense coverage</CardTitle>
        <CardDescription>
          This check shows which approved bills are outside active-budget variance or could not be verified. It does not change the bill, its
          posting, or what is owed.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <label className="flex max-w-xs flex-col gap-1 text-sm">
          Invoice year
          <select
            value={year}
            onChange={(event) => setYear(event.target.value)}
            className="h-9 rounded-md border bg-background px-2"
          >
            <option value="all">All years</option>
            {years.map((item) => <option key={item} value={item}>{item}</option>)}
          </select>
        </label>
        {query.isFetching && !query.isPaused && <p role="status" className="text-sm text-muted-foreground">Checking approved bills and active budgets…</p>}
        {(query.isError || query.isPaused) && (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-destructive">Could not verify vendor expense coverage.</p>
            <Button variant="outline" size="sm" onClick={() => void query.refetch()}>Retry</Button>
          </div>
        )}
        {verified && groups.map(({ key, title }) => {
          const group = bills.filter((bill) => bill.coverage === key);
          if (key === "unverified" && !group.length) return null;
          const total = group.reduce((sum, bill) => sum + bill.amountCents, 0);
          return (
            <section key={key} className="space-y-2 rounded-lg border p-3">
              <h3 className="font-medium">{title}</h3>
              <p className="text-sm text-muted-foreground tabular-nums">
                {group.length} bill{group.length === 1 ? "" : "s"}{Number.isSafeInteger(total) ? ` · ${money(total)}` : ""}
              </p>
              {!group.length && <p className="text-sm text-muted-foreground">None in this period.</p>}
              {group.map((bill) => {
                const label = (
                  <>
                    <span>
                      <strong>{bill.vendor_name_snapshot || "Vendor"} · {bill.invoice_number}</strong>
                      <span className="block text-sm text-muted-foreground">
                        {bill.invoice_date} · {bill.category}
                        {bill.departmentId && ` · ${names.get(bill.departmentId) ?? "Assigned department"}`}
                      </span>
                    </span>
                    <span className="font-medium tabular-nums">{money(bill.amountCents)}</span>
                  </>
                );
                return (
                  <div key={bill.id} className="border-t pt-2">
                    {key === "unclassified" && financeHead ? (
                      <button
                        type="button"
                        className="flex w-full flex-wrap justify-between gap-2 text-left"
                        aria-expanded={openId === bill.id}
                        onClick={() => setOpenId(openId === bill.id ? null : bill.id)}
                      >{label}</button>
                    ) : <div className="flex flex-wrap justify-between gap-2">{label}</div>}
                    {key === "unclassified" && financeHead && openId === bill.id && (
                      <div className="mt-3">
                        <VendorBudgetClassification
                          billId={bill.id} financeHead={financeHead} viewerId={viewerId}
                          invoiceDate={bill.invoice_date} category={bill.category}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          );
        })}
      </CardContent>
    </Card>
  );
}
