"use client";

import { AlertTriangle, ArrowUpRight, CircleCheck, Gauge, Wallet } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";

import { ghs } from "@/lib/palmstead/format";
import { useOverviewComplaints, useOverviewLeads } from "@/lib/palmstead/use-manager-overview";
import { useAuthStore } from "@/stores/auth/auth-store";
import styles from "./home-workspace.module.css";

export function MetricCards() {
  const leads = useOverviewLeads();
  const complaints = useOverviewComplaints();
  const { data } = leads;
  const isManager = useAuthStore((state) => state.profile?.role === "manager");

  const cards = [
    { icon: Gauge, label: isManager ? "Total leads" : "My leads", value: data?.totalLeads, metric: "leads" },
    {
      icon: CircleCheck,
      label: isManager ? "Fully paid clients" : "My fully paid clients",
      value: data?.fullyPaidCount,
      metric: "fully-paid",
    },
    {
      icon: Wallet,
      label: isManager ? "Outstanding balance" : "My outstanding balance",
      value: data ? ghs(data.outstanding) : null,
      metric: "outstanding",
    },
    {
      icon: AlertTriangle,
      label: isManager ? "Open complaints" : "My open complaints",
      value: complaints.data,
      metric: "complaints",
    },
  ];

  return (
    <div className={styles.metrics}>
      {(leads.isError || complaints.isError) && <p role="status" className="text-xs text-destructive">Some sales figures couldn’t be loaded.</p>}
      <ul role="list" aria-label={isManager ? "Company sales figures" : "My sales figures"} className={styles.metricCells}>
        {cards.map(({ icon: Icon, label, value, metric }) => {
          const { isError, isLoading, isPaused } = metric === "complaints" ? complaints : leads;
          return (
            <li key={metric}>
              <Link href={`/dashboard/default/insights?metric=${metric}`} className={styles.metricCard}>
                <span className={styles.metricIcon} data-metric={metric}><Icon size={18} aria-hidden="true" /></span>
                <span className={styles.metricLabel}>{label}</span>
                <strong className={styles.metricValue}>{isError || isPaused ? "Unavailable" : isLoading ? "Loading…" : value ?? "—"}</strong>
                <ArrowUpRight className={styles.metricArrow} size={15} aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
