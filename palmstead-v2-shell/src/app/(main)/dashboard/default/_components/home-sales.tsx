"use client";

import { useState } from "react";
import { MetricCards } from "./metric-cards";
import { PerformanceOverview } from "./performance-overview";
import { SubscriberOverview } from "./subscriber-overview";
import { useAuthStore } from "@/stores/auth/auth-store";
import styles from "./home-workspace.module.css";

export function HomeSales() {
  const isManager = useAuthStore((store) => store.profile?.role === "manager");
  const [mobileView, setMobileView] = useState<"collections" | "pipeline">("collections");
  return (
    <section className={styles.sales} data-mobile-view={mobileView} aria-labelledby="home-sales-title">
      <header className={styles.salesHeader}>
        <h2 id="home-sales-title">{isManager ? "Company Sales Overview" : "My Sales Overview"}</h2>
      </header>
      <div className={styles.salesSummary}><MetricCards /></div>
      <div className={styles.mobileSalesNav} role="group" aria-label="Sales charts">
        <button type="button" aria-pressed={mobileView === "collections"} aria-controls="home-sales-collections" onClick={() => setMobileView("collections")}>Collections</button>
        <button type="button" aria-pressed={mobileView === "pipeline"} aria-controls="home-sales-pipeline" onClick={() => setMobileView("pipeline")}>Pipeline</button>
      </div>
      <div className={styles.salesGrid}>
        <div id="home-sales-collections" className={styles.moneyPanel}><PerformanceOverview /></div>
        <div id="home-sales-pipeline" className={styles.pipelineSlot}><SubscriberOverview /></div>
      </div>
    </section>
  );
}
