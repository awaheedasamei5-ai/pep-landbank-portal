// Composition port of the selected Vision UI Free React dashboard.
// Creative Tim / Simmmple, MIT; upstream commit 78762699ec3de2882dda9ee9ea3bec164fc94f88.
// The existing PALMSTEAD shell supplies auth, navigation and actual dashboard panels.
import type { ReactNode } from "react";
import styles from "./vision-home-layout.module.css";
import top from "./vision-top-deck.module.css";
import header from "./vision-header.module.css";

type HomeMetric = readonly [ReactNode, ReactNode, ReactNode, ReactNode];
type Slots = {
  motionPaused?: boolean;
  headerSearch: ReactNode;
  headerUtilities: ReactNode;
  sidebarToggle?: ReactNode;
  headerCall?: ReactNode;
  headerMonth: ReactNode;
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

export function VisionHomeLayout({motionPaused,headerSearch,headerUtilities,sidebarToggle,headerCall,headerMonth,news,metrics,welcome,satisfaction,pipeline,sales,activeUsers,operations,upcomingVisits,bannerMap,supportingPanels}: Slots) {
  return <main className={styles.canvas} data-vision-motion-paused={motionPaused||undefined} aria-labelledby="vision-dashboard-title">
    <header className={header.layout} data-vision-dashboard-header data-with-call={!!headerCall||undefined}>
      <h1 className={header.title} id="vision-dashboard-title">Dashboard</h1>
      <p className={header.crumb}>Pages / Dashboard</p>
      {sidebarToggle&&<div className={header.openerSlot}>{sidebarToggle}</div>}
      <div className={header.searchSlot}>{headerSearch}</div>
      <div className={header.utilitySlot}>{headerUtilities}</div>
      {headerCall&&<div className={header.callSlot}>{headerCall}</div>}
      <div className={header.periodSlot}>{headerMonth}</div>
    </header>
    <div className={top.container}>
      <div className={top.deck}>
        <div className={top.welcomeSlot}>{welcome}</div>
        <section className={`${styles.metrics} ${top.metrics}`} aria-label="Pipeline and payment summary">
          {metrics.map((metric,index)=><div key={index} className={styles.metric}>{metric}</div>)}
        </section>
      </div>
      <section className={top.secondary} aria-label="Company News, customer satisfaction and pipeline">
        <div className={top.newsSlot}>{news}</div>
        <div className={top.satisfactionSlot}>{satisfaction}</div>
        <div className={top.pipelineSlot}>{pipeline}</div>
      </section>
    </div>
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
