// Composition port of the selected Vision UI Free React dashboard.
// Creative Tim / Simmmple, MIT; upstream commit 78762699ec3de2882dda9ee9ea3bec164fc94f88.
// The existing PALMSTEAD shell supplies auth, navigation and actual dashboard panels.
import type { ReactNode } from "react";
import styles from "./vision-home-layout.module.css";

type HomeMetric = readonly [ReactNode, ReactNode, ReactNode, ReactNode];
type Slots = {
  motionPaused?: boolean;
  headerActions: ReactNode;
  sidebarToggle: ReactNode;
  headerShortcuts?: ReactNode;
  news?: ReactNode;
  metrics: HomeMetric;
  welcome: ReactNode;
  satisfaction: ReactNode;
  pipeline: ReactNode;
  sales: ReactNode;
  activeUsers: ReactNode;
  operations: ReactNode;
  upcomingVisits: ReactNode;
  bannerMap?: ReactNode;
  supportingPanels?: ReactNode;
};

export function VisionHomeLayout({motionPaused,headerActions,sidebarToggle,headerShortcuts,news,metrics,welcome,satisfaction,pipeline,sales,activeUsers,operations,upcomingVisits,bannerMap,supportingPanels}: Slots) {
  return <main className={styles.canvas} data-vision-motion-paused={motionPaused||undefined} aria-labelledby="vision-dashboard-title">
    <header className={styles.navbar}>
      <div className={styles.navLead}>{sidebarToggle}<div className={styles.navTitles}><p className={styles.crumb}>Pages / Dashboard</p><h1 id="vision-dashboard-title">Dashboard</h1></div></div>
      <div className={styles.navTools}><div className={styles.navActions}>{headerActions}</div>{headerShortcuts}</div>
    </header>
    {news}
    <section className={styles.metrics} aria-label="Pipeline and payment summary">
      {metrics.map((metric,index)=><div key={index} className={styles.metric}>{metric}</div>)}
    </section>
    <section className={styles.spotlights} aria-label="Welcome, customer satisfaction and pipeline">
      <div className={styles.welcome}>{welcome}</div>
      <div className={styles.satisfaction}>{satisfaction}</div>
      <div className={styles.pipeline}>{pipeline}</div>
    </section>
    <section className={styles.trends} aria-label="Sales and team activity">
      <div className={styles.sales}>{sales}</div>
      <div className={styles.activity}>{activeUsers}</div>
    </section>
    <section className={styles.details} aria-label="Operations">
      <div className={styles.operations}>{operations}</div>
      </section>
    <section className={styles.fieldPair} aria-label="Banner map and upcoming visits">
      {bannerMap}
      {upcomingVisits}
    </section>
    {supportingPanels}
  </main>;
}
