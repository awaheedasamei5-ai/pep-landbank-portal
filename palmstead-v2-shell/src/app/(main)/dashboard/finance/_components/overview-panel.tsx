"use client";

import Link from "next/link";

import { Clock, TrendingDown, TrendingUp, Wallet } from "lucide-react";
import { useQuery } from "@tanstack/react-query";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { ghs } from "@/lib/palmstead/format";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

import { CashFlowChart } from "./cash-flow-chart";
import { ExpenseCategoryBreakdown } from "./expense-category-breakdown";
import { useFinanceOverview } from "./use-finance-overview";

// Real Overview (Part B.2). Same visual language as dashboard/default's
// own MetricCards, same real source columns (leads.grand_total/amt_paid)
// for collected/outstanding so the two screens never silently disagree.
export function OverviewPanel() {
  const profile = useAuthStore((s) => s.profile);
  const isManager = profile?.role === "manager";
  const overview = useFinanceOverview(isManager, profile?.key);
  const { isLoading } = overview;
  const unavailable = overview.isError || overview.isPaused;
  const data = unavailable ? undefined : overview.data;

  const pendingCount = (data?.pendingPaymentsCount ?? 0) + (data?.pendingExpensesCount ?? 0);

  const cards = [
    { icon: TrendingUp, label: "Collected this month", value: data ? ghs(data.collectedThisMonth) : null },
    {
      icon: Wallet,
      label: isManager ? "Outstanding (company-wide)" : "Outstanding (your leads)",
      value: data ? ghs(data.outstanding) : null,
    },
    { icon: TrendingDown, label: "Recognized spend this month", value: data ? ghs(data.expenseBurnThisMonth) : null },
    { icon: Clock, label: "Pending approvals", value: data ? String(pendingCount) : null },
  ];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-lg font-medium">Overview</h2>
        <p className="text-sm text-muted-foreground">
          {isManager ? "Real company-wide financial snapshot." : "Your own collected and outstanding this month."}
        </p>
      </div>

      {unavailable ? (
        <Alert variant="destructive" role="alert">
          <AlertTitle>Finance totals unavailable</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>Not all records could be verified. Totals and charts are hidden to avoid showing incomplete figures.</span>
            <Button type="button" variant="outline" size="sm" disabled={overview.isFetching || overview.isPaused} onClick={() => void overview.refetch()}>
              {overview.isFetching ? "Retrying…" : "Retry"}
            </Button>
          </AlertDescription>
        </Alert>
      ) : (
        <div className="grid grid-cols-1 gap-4 *:data-[slot=card]:bg-linear-to-t *:data-[slot=card]:from-primary/5 *:data-[slot=card]:to-card *:data-[slot=card]:shadow-xs sm:grid-cols-2 xl:grid-cols-4 dark:*:data-[slot=card]:bg-card">
          {cards.map((c) => (
            <Card key={c.label}>
              <CardHeader>
                <CardTitle>
                  <div className="flex size-7 items-center justify-center rounded-lg border bg-muted text-muted-foreground">
                    <c.icon className="size-4" />
                  </div>
                </CardTitle>
                <CardDescription>{c.label}</CardDescription>
              </CardHeader>
              <CardContent className="flex flex-col gap-1">
                <div className="font-medium text-3xl tabular-nums leading-none tracking-tight">
                  {isLoading ? <span className="text-lg text-muted-foreground">Loading…</span> : c.value}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {isManager && <TreasuryPosition profileKey={profile?.key} />}

      {isManager && (
        <Alert>
          <AlertTitle>Payment balance review</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>
              Check pipeline balances against approved payment entries before correcting a record or issuing a receipt.
            </span>
            <Button asChild variant="outline" size="sm">
              <Link href="/dashboard/data-check#payment-reconciliation-title">Open review list</Link>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {data && (
        <>
          <p className="text-xs text-muted-foreground">Spending includes approved direct expenses and accepted request receipts. Paid advances await receipt retirement and are excluded.</p>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
            <CashFlowChart data={data.monthlyTrend} isManager={isManager} />
            <ExpenseCategoryBreakdown data={data.categoryBreakdown} />
          </div>
        </>
      )}
    </div>
  );
}


type TreasuryVault = { id: string; kind: "bank" | "cash"; balance: number };

function TreasuryPosition({ profileKey }: { profileKey: string | undefined }) {
  const position = useQuery({
    queryKey: ["finance-cash-position", profileKey],
    enabled: Boolean(profileKey),
    queryFn: async () => {
      const sb = requireSupabase();
      const auth = await sb.auth.getUser();
      if (auth.error || !auth.data.user) throw new Error("Your session has expired. Please sign in again.");
      const result = await sb.rpc("finance_list_vault_balances");
      if (result.error) throw result.error;
      if (!Array.isArray(result.data)) throw new Error("The vault register returned an incomplete response.");
      const vaults = result.data as TreasuryVault[];
      if (vaults.some((vault) => !["bank", "cash"].includes(vault.kind) || !Number.isFinite(Number(vault.balance)))) {
        throw new Error("The vault register contains an invalid balance.");
      }
      return {
        count: vaults.length,
        bank: vaults.filter((vault) => vault.kind === "bank").reduce((sum, vault) => sum + Number(vault.balance), 0),
        cash: vaults.filter((vault) => vault.kind === "cash").reduce((sum, vault) => sum + Number(vault.balance), 0),
      };
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Bank & cash position</CardTitle>
        <CardDescription>
          Book balances from recorded vault movements. Bank statement reconciliation is a separate check.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {position.isPending ? (
          <p className="text-sm text-muted-foreground">Loading vault balances…</p>
        ) : position.isError ? (
          <p role="alert" className="text-sm text-destructive">
            Vault balances could not be verified. Open the vault register to review them.
          </p>
        ) : position.data.count === 0 ? (
          <p className="text-sm text-muted-foreground">No bank or cash vaults have been set up yet.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <p className="text-sm text-muted-foreground">Bank book balance</p>
              <p className="text-2xl font-semibold tabular-nums">{ghs(position.data.bank)}</p>
            </div>
            <div className="flex flex-col gap-1">
              <p className="text-sm text-muted-foreground">Cash book balance</p>
              <p className="text-2xl font-semibold tabular-nums">{ghs(position.data.cash)}</p>
            </div>
          </div>
        )}
      </CardContent>
      <CardFooter>
        <Button asChild variant="outline" size="sm">
          <Link href="/dashboard/finance?tab=vaults">Open vault register</Link>
        </Button>
      </CardFooter>
    </Card>
  );
}

