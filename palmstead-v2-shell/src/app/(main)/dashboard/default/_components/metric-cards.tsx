"use client";

import { ArrowUpRight, Minus } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";

import { homeMetricHref, type HomeMetric } from "@/lib/palmstead/home-drilldown";
import { useOverviewComplaints, useOverviewLeads } from "@/lib/palmstead/use-manager-overview";
import { useAuthStore } from "@/stores/auth/auth-store";
import reference from "./reference-home.module.css";
import { homeCedi } from "./home-currency";

export function MetricCards() {
  const leads = useOverviewLeads();
  const complaints = useOverviewComplaints();
  const { data } = leads;
  const isManager = useAuthStore((state) => state.profile?.role === "manager");

  const cards: { label: string; value: number | string | null | undefined; metric: HomeMetric }[] = [
    { label: isManager ? "Total leads" : "My leads", value: data?.totalLeads, metric: "leads" },
    {
      label: isManager ? "Fully paid clients" : "My fully paid clients",
      value: data?.fullyPaidCount,
      metric: "fully-paid",
    },
    {
      label: isManager ? "Outstanding balance" : "My outstanding balance",
      value: data ? homeCedi(data.outstanding) : null,
      metric: "outstanding",
    },
    {
      label: isManager ? "Open complaints" : "My open complaints",
      value: complaints.data,
      metric: "complaints",
    },
  ];

  return (
    <div>
      {(leads.isError || complaints.isError) && <p role="status" className="text-xs text-destructive">Some sales figures couldn’t be loaded.</p>}
      <ul role="list" aria-label={isManager ? "Company sales figures" : "My sales figures"} className={reference.tiles}>
        {cards.map(({ label, value, metric }) => {
          const { isError, isLoading, isPaused } = metric === "complaints" ? complaints : leads;
          const shown = isError || isPaused ? "Unavailable" : isLoading ? "Loading…" : value ?? "—";
          const hasValue = !isError && !isPaused && !isLoading && value != null;
          return (
            <li key={metric}>
              <Link prefetch={false} href={homeMetricHref(metric)} className={reference.tile} data-metric={metric}>
                <span className={reference.tileTitle}>{label}</span>
                <span className={reference.tileArrow} aria-hidden="true"><ArrowUpRight size={13} /></span>
                <div className={reference.tileReading}>
                  <strong className={reference.tileAmount} data-live-value={hasValue || undefined} key={String(shown)}>{shown}</strong>
                  <span className={reference.tileDelta} data-trend="unavailable" aria-label="No verified comparison">
                    <Minus size={11} aria-hidden="true" /> <span>No trend yet</span>
                  </span>
                </div>
                <small className={reference.metricCaption}>Current total</small>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
