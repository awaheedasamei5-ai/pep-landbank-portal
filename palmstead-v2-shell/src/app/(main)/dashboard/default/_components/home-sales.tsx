"use client";

import { MetricCards } from "./metric-cards";
import { PerformanceOverview } from "./performance-overview";
import { SubscriberOverview } from "./subscriber-overview";
import { useAuthStore } from "@/stores/auth/auth-store";
import styles from "./home-workspace.module.css";
import reference from "./reference-home.module.css";

export function HomeSales() {
  const isManager = useAuthStore((store) => store.profile?.role === "manager");
  return (
    <section className={`${styles.sales} ${reference.workspace}`} aria-labelledby="home-sales-title">
      <header className={styles.salesHeader}>
        <h2 id="home-sales-title" className={reference.greeting}>{isManager ? "Company Sales Overview" : "My Sales Overview"}</h2>
      </header>
      <div className={reference.featureGrid}><MetricCards /><PerformanceOverview /></div>
      <SubscriberOverview />
    </section>
  );
}
