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
      <header className={styles.salesHeader}>
        <p className={styles.eyebrow}>{isManager ? "Management · Company view" : "Staff · Personal view"}</p>
        <h1 id="home-sales-title">{isManager ? "Company sales" : "My sales"}</h1>
        <p>Track approved payments and the value of leads separately.</p>
      </header>
      <MetricCards />
      <div className={styles.salesGrid}>
        <div className={styles.moneyPanel}><PerformanceOverview /></div>
        <SubscriberOverview />
      </div>
    </section>
  );
}
