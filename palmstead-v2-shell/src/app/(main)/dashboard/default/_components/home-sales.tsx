"use client";

import { MetricCards } from "./metric-cards";
import { PerformanceOverview } from "./performance-overview";
import { SubscriberOverview } from "./subscriber-overview";
import { useAuthStore } from "@/stores/auth/auth-store";
import styles from "./home-workspace.module.css";

export function HomeSales() {
  const isManager = useAuthStore((store) => store.profile?.role === "manager");
  return (
    <section className={styles.sales} aria-labelledby="home-sales-title">
      <div className={styles.salesHero}>
      <header className={styles.salesHeader}>
        <p className={styles.eyebrow}>{isManager ? "Management · Company view" : "Staff · Personal view"}</p>
        <h2 id="home-sales-title">{isManager ? "Company Sales Overview" : "My Sales Overview"}</h2>
        <p>Your sales position at a glance. Approved collections and pipeline value are tracked separately.</p>
      </header>
      <MetricCards />
      </div>
      <div className={styles.salesGrid}>
        <div className={styles.moneyPanel}><PerformanceOverview /></div>
        <SubscriberOverview />
      </div>
    </section>
  );
}
