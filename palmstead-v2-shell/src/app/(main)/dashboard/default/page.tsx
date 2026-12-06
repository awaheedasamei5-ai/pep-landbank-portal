import { Suspense } from "react";

import { BannerOverview } from "./_components/banner-overview";
import { HomeSatisfactionPanel } from "./_components/home-satisfaction-panel";
import { HomeSales } from "./_components/home-sales";
import { HomeWorkspace } from "./_components/home-workspace";
import { SubscriberOverview } from "./_components/subscriber-overview";
import { CompanyUpdates, WorkspaceHome } from "./_components/workspace-home";
import styles from "./_components/home-workspace.module.css";

export default function Page() {
  return (
    <Suspense fallback={<div role="status" className="py-4 text-sm text-muted-foreground">Loading Home…</div>}>
      <HomeWorkspace
        overview={
          <div className={styles.overview}>
            <WorkspaceHome />
            <div className={styles.secondary}>
              <SubscriberOverview />
              <BannerOverview />
            </div>
            <HomeSatisfactionPanel />
            <CompanyUpdates />
          </div>
        }
        sales={<HomeSales />}
      />
    </Suspense>
  );
}
