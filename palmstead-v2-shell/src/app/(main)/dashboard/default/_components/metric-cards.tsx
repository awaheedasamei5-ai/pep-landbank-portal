"use client";

import { AlertTriangle, ArrowUpRight, CircleCheck, Gauge, Wallet } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";

import { Card } from "@/components/ui/card";
import { ghs } from "@/lib/palmstead/format";
import { useOverviewComplaints, useOverviewLeads } from "@/lib/palmstead/use-manager-overview";
import { useAuthStore } from "@/stores/auth/auth-store";
import desktop from "./home-desktop.module.css";

export function MetricCards() {
  const leads = useOverviewLeads();
  const complaints = useOverviewComplaints();
  const { data } = leads;
  const isManager = useAuthStore((state) => state.profile?.role === "manager");

  const cards = [
    { icon: Gauge, label: isManager ? "Total leads" : "My leads", value: data?.totalLeads, metric: "leads" },
    {
      icon: Wallet,
      label: isManager ? "Outstanding balance" : "My outstanding balance",
      value: data ? ghs(data.outstanding) : null,
      metric: "outstanding",
    },
    {
      icon: CircleCheck,
      label: isManager ? "Fully paid clients" : "My fully paid clients",
      value: data?.fullyPaidCount,
      metric: "fully-paid",
    },
    {
      icon: AlertTriangle,
      label: isManager ? "Open complaints" : "My open complaints",
      value: complaints.data,
      metric: "complaints",
    },
  ];

  return (
    <section aria-label={isManager ? "Company sales overview" : "My sales overview"} className={`grid min-w-0 gap-2.5 ${desktop.metrics}`}>
      <div className={`flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 ${desktop.headline}`}>
        <h2 className="font-heading text-base font-semibold">{isManager ? "Company sales overview" : "My sales overview"}</h2>
        <span className="text-xs text-muted-foreground">Select a figure to see details</span>
      </div>
      {(leads.isError || complaints.isError) && <p role="status" className="text-xs text-destructive">Sales figures couldn’t be loaded.</p>}
      <Card className={`min-w-0 gap-0 py-0 ${desktop.metricStrip}`}>
        <ul className={`grid min-w-0 grid-cols-2 gap-px bg-border xl:grid-cols-[1fr_1.45fr_1fr_1fr] ${desktop.metricCells}`}>
          {cards.map(({ icon: Icon, label, value, metric }) => {
            const { isError, isLoading } = metric === "complaints" ? complaints : leads;
            return (
              <li key={metric} className={metric === "outstanding" ? "min-w-0 bg-[color-mix(in_srgb,var(--primary)_8%,var(--card))]" : "min-w-0 bg-card"}>
                <Link
                  href={`/dashboard/default/insights?metric=${metric}`}
                  aria-label={`View ${label.toLowerCase()} details`}
                  className={`group/metric flex h-full min-h-24 min-w-0 flex-col justify-between gap-2 px-3 py-3 transition-colors hover:bg-muted/65 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-4 sm:py-4 ${desktop.metricLink}`}
                >
                  <span className="flex items-start justify-between gap-1.5 text-xs font-medium leading-snug text-muted-foreground sm:text-sm">
                    <span className="flex min-w-0 items-start gap-1.5"><Icon className="mt-0.5 hidden size-3.5 shrink-0 text-primary sm:block" aria-hidden="true" />{label}</span>
                    <ArrowUpRight className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                  </span>
                  <span className="font-heading text-lg font-semibold leading-tight tracking-tight wrap-anywhere tabular-nums sm:text-2xl">
                    {isError ? <span className="text-xs text-muted-foreground">Unavailable</span> : isLoading ? (
                      <span className="text-xs text-muted-foreground">Loading…</span>
                    ) : value ?? "—"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </Card>
    </section>
  );
}
