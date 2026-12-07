import { Suspense } from "react";

import { BannerOverview } from "./_components/banner-overview";
import { HomeSales } from "./_components/home-sales";
import { HomeWorkspace } from "./_components/home-workspace";
import { MetricCards } from "./_components/metric-cards";
import { PerformanceOverview } from "./_components/performance-overview";
import reference from "./_components/reference-home.module.css";
import { SubscriberOverview } from "./_components/subscriber-overview";
import { CompanyUpdates, WorkspaceHome } from "./_components/workspace-home";
import styles from "./_components/home-workspace.module.css";

export default function Page() {
  return (
    <Suspense fallback={<div role="status" className="py-4 text-sm text-muted-foreground">Loading Home…</div>}>
      <HomeWorkspace
        overview={
          <div className={`${styles.overview} ${reference.workspace}`}>
            <WorkspaceHome
              lead={<div className={reference.featureGrid}><MetricCards /><PerformanceOverview /></div>}
              breakdown={<SubscriberOverview />}
            />
            <BannerOverview />
            <CompanyUpdates />
          </div>
        }
        sales={<HomeSales />}
      />
    </Suspense>
  );
}
