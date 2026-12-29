"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { fmtLongDate, ghs } from "../lib/format";
import { formatEngagementCash, sumEngagementCashPesewas } from "../lib/exactEngagementCash";
import type { ActivityLogEntry, Lead, Payment, SiteVisit } from "../../types/domain";
import { periodToRange } from "../lib/engagementPeriod";
import { useEngagementDashboard, type EngagementDrillDownKey } from "../hooks/useEngagementDashboard";
import { EngagementDrillDownSheet } from "./EngagementDrillDownSheet";
import { EngagementPeriodFilterBar } from "./EngagementPeriodFilterBar";
import styles from "./EngagementDashboardPanel.module.css";

const dayChartConfig = { count: { label: "Calls", color: "var(--chart-1)" } } satisfies ChartConfig;
const monthChartConfig = { count: { label: "Calls", color: "var(--chart-2)" } } satisfies ChartConfig;

// docs/plans/29-company-leads-full-system-blueprint.md Section 7.2,
// generalized for Pipeline and Client Database -- the real
// UNIFIED_CUSTOMER_ENGAGEMENT_SYSTEM.xlsx Dashboard tab (12 KPI tiles in
// two real rows + two charts). Takes already-scoped data (own leads,
// company-wide leads, or a single feature's leads) rather than fetching
// anything itself -- every app wraps this with its own thin data-fetching
// component, same as CompanyLeadsDashboardPanel does.
export function EngagementDashboardPanel({
  leads,
  activity,
  visits,
  payments,
  isLoading,
  cashVerified = true,
  cashPending = false,
  exactCash = false,
  onRetryCash,
  heading = "Engagement dashboard",
}: {
  leads: Lead[];
  activity: ActivityLogEntry[];
  visits: SiteVisit[];
  payments: Payment[];
  isLoading?: boolean;
  cashVerified?: boolean;
  cashPending?: boolean;
  exactCash?: boolean;
  onRetryCash?: () => void;
  heading?: string;
}) {
  const { filter, setFilter, metrics, drilldown, activityDates } = useEngagementDashboard(leads, activity, visits, payments);
  const [openKey, setOpenKey] = useState<EngagementDrillDownKey | null>(null);

  if (isLoading) {
    return <section className={styles.wrap} aria-label={heading} aria-busy="true">
      <div className={styles.filterRow}><h2 className={styles.heading}>{heading}</h2><span className="text-muted-foreground text-sm">Loading activity…</span></div>
      <div className={styles.tileGrid}>{Array.from({ length: 12 }, (_, index) =>
        <div className={styles.tile} key={index}><Skeleton className="mb-2 h-6 w-20" /><Skeleton className="h-3 w-24 max-w-full" /></div>)}</div>
      <div className={styles.chartGrid}><Skeleton className="h-64 w-full" /><Skeleton className="h-64 w-full" /></div>
    </section>;
  }

  const row1: { label: string; value: string; key: EngagementDrillDownKey }[] = [
    { label: "Calls logged", value: String(metrics.callsLogged), key: "callsLogged" },
    { label: "Avg calls / active day", value: metrics.avgCallsPerActiveDay.toFixed(1), key: "avgCallsPerActiveDay" },
    { label: "Confirmed visits in period", value: String(metrics.siteVisitsInPeriod), key: "siteVisitsInPeriod" },
    { label: "Clients with confirmed visit", value: String(metrics.clientsEverVisited), key: "clientsEverVisited" },
    { label: "Bought clients", value: String(metrics.boughtClients), key: "boughtClients" },
    { label: "Not yet bought", value: String(metrics.notYetBought), key: "notYetBought" },
  ];
  const periodPayments = drilldown.cashInPeriod;
  const periodPesewas = exactCash && periodPayments.kind === "payments" ? sumEngagementCashPesewas(periodPayments.rows) : null;
  const showCash = cashVerified && (!exactCash || periodPesewas !== null);
  const row2: { label: string; value: string; warn?: boolean; key: EngagementDrillDownKey }[] = [
    { label: "Cash in — period", value: showCash ? (periodPesewas !== null ? formatEngagementCash(periodPesewas) : ghs(metrics.cashInPeriod)) : "—", key: "cashInPeriod" },
    { label: "Outstanding balance", value: ghs(metrics.outstandingBalance), key: "outstandingBalance" },
    { label: "Clients in register", value: String(metrics.clientsInRegister), key: "clientsInRegister" },
    { label: "Open follow-ups due", value: String(metrics.openFollowUpsDue), warn: metrics.openFollowUpsDue > 0, key: "openFollowUpsDue" },
    { label: "Active deals", value: String(metrics.activeDeals), key: "activeDeals" },
    { label: "Call days in period", value: String(metrics.callDaysInPeriod), key: "callDaysInPeriod" },
  ];

  const range = periodToRange(filter);
  const periodLabel = range.from === range.to ? fmtLongDate(range.from) : `${fmtLongDate(range.from)} – ${fmtLongDate(range.to)}`;

  return (
    <section className={styles.wrap}>
      <div className={styles.filterRow}>
        <h2 className={styles.heading}>{heading}</h2>
        <EngagementPeriodFilterBar filter={filter} onChange={setFilter} activityDates={activityDates} showGranularityTabs={false} />
      </div>

      {!showCash && <div className="my-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <p role="status">{cashPending ? "Checking cash totals…" : "Cash totals are unavailable because the visible payments do not reconcile with the register."}</p>
        {onRetryCash && !cashPending && <button type="button" className="underline underline-offset-4 hover:text-foreground" onClick={onRetryCash}>Retry cash totals</button>}
      </div>}
      <div className={styles.tileGrid}>
        {[...row1, ...row2].map((t) => (
          <button key={t.label} type="button" className={styles.tile} disabled={!showCash && t.key === "cashInPeriod"} onClick={() => setOpenKey(t.key)}>
            <div className={`${styles.tileValue} ${"warn" in t && t.warn ? styles.tileValueWarn : ""}`}>{t.value}</div>
            <div className={styles.tileLabel}>{t.label}</div>
          </button>
        ))}
      </div>

      <div className={styles.chartGrid}>
        <Card>
          <CardHeader>
            <CardTitle className="font-normal">Call activity — day by day</CardTitle>
            <CardDescription>{filter.month === "all" ? `Months of ${filter.year}` : "Selected month"}</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={dayChartConfig} className="aspect-auto h-52 w-full">
              <BarChart data={metrics.dayChart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeOpacity={0.5} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} interval={metrics.dayChart.length > 20 ? 2 : 0} />
                <YAxis tickLine={false} axisLine={false} width={28} allowDecimals={false} />
                <ChartTooltip content={<ChartTooltipContent className="w-32" />} />
                <Bar dataKey="count" fill="var(--color-count)" radius={3} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="font-normal">Calls by month</CardTitle>
            <CardDescription>{filter.year}</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={monthChartConfig} className="aspect-auto h-52 w-full">
              <BarChart data={metrics.monthChart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeOpacity={0.5} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} fontSize={11} />
                <YAxis tickLine={false} axisLine={false} width={28} allowDecimals={false} />
                <ChartTooltip content={<ChartTooltipContent className="w-32" />} />
                <Bar dataKey="count" fill="var(--color-count)" radius={3} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      <EngagementDrillDownSheet entry={openKey && (showCash || openKey !== "cashInPeriod") ? drilldown[openKey] : null} periodLabel={periodLabel} exactCash={exactCash} onOpenChange={(open) => !open && setOpenKey(null)} />
    </section>
  );
}
