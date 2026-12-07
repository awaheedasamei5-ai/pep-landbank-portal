"use client";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";

import { homeMetricHref, type HomeMetric } from "@/lib/palmstead/home-drilldown";
import { useOverviewComplaints, useOverviewLeads } from "@/lib/palmstead/use-manager-overview";
import { useAuthStore } from "@/stores/auth/auth-store";
import styles from "./home-workspace.module.css";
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
    <div className={styles.metrics}>
      {(leads.isError || complaints.isError) && <p role="status" className="text-xs text-destructive">Some sales figures couldn’t be loaded.</p>}
      <ul role="list" aria-label={isManager ? "Company sales figures" : "My sales figures"} className={styles.metricCells}>
        {cards.map(({ label, value, metric }) => {
          const { isError, isLoading, isPaused } = metric === "complaints" ? complaints : leads;
          return (
            <li key={metric}>
              <Link prefetch={false} href={homeMetricHref(metric)} className={styles.metricCard} data-metric={metric}>
                <span className={styles.metricLabel}>{label}</span>
                <strong className={styles.metricValue}>{isError || isPaused ? "Unavailable" : isLoading ? "Loading…" : value ?? "—"}</strong>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
