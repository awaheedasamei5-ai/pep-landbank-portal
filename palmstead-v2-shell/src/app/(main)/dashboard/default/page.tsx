import { SubscriberOverview } from "./_components/subscriber-overview";
import { CompanyUpdates, WorkspaceHome } from "./_components/workspace-home";
import { BannerOverview } from "./_components/banner-overview";
import desktop from "./_components/home-desktop.module.css";

export default function Page() {
  const desktopSalesPreview = process.env.NEXT_PUBLIC_PALMSTEAD_HOME_SALES_STUDIO === "1";
  const overviewExtras = <>
    <div className={`grid min-w-0 items-stretch gap-4 xl:grid-cols-2 ${desktop.overviewPortfolioGrid}`}>
      <SubscriberOverview />
      <BannerOverview />
    </div>
    <CompanyUpdates />
  </>;

  return (
    <div
      className={`@container/main flex flex-col gap-4 md:gap-6 ${desktop.overviewStudio}`}
      data-home-overview={(process.env.NEXT_PUBLIC_PALMSTEAD_DESKTOP_HOME_STUDIO ?? "1") === "1" ? "studio" : undefined}
    >
      {desktopSalesPreview ? <WorkspaceHome overviewExtras={overviewExtras} /> : <>
        <WorkspaceHome />
        {overviewExtras}
      </>}
    </div>
  );
}


