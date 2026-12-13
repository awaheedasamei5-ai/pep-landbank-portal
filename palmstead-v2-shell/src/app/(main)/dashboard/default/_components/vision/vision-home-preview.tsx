"use client";
import { Search } from "lucide-react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { AccountSwitcher } from "@/app/(main)/dashboard/_components/header/account-switcher";
import { AnnouncementsBell } from "@/app/(main)/dashboard/_components/header/announcements-bell";
import { ThemeSwitcher } from "@/app/(main)/dashboard/_components/header/theme-switcher";
import { useAuthStore } from "@/stores/auth/auth-store";
import { VisionHomeLayout } from "./vision-home-layout";
import { useVisionMetrics, VisionWelcome, VisionSatisfaction } from "./vision-home-first-panels";
import { VisionPresence } from "./vision-presence";
import { VisionOperations } from "./vision-operations";
import { VisionSales } from "./vision-sales";
import { VisionPipeline, VisionUpcomingVisits } from "./vision-field-panels";
import { HomeMissionsOperations, useHomeMissionsViewer } from "../home-missions-operations";
import { BannerOverview } from "../banner-overview";
import { HomeCompanyNews } from "../home-company-news";

export function VisionHomePreview() {
  const profile=useAuthStore(s=>s.profile);
  const viewer={active:profile?.active===true,role:profile?.role==="manager"?"manager" as const:"agent" as const,staffKey:profile?.key??""};
  const metrics=useVisionMetrics(viewer);
  const missionStaff=useHomeMissionsViewer();
  return <VisionHomeLayout
    headerActions={<><SidebarTrigger aria-label="Toggle sidebar"/><button type="button" aria-label="Search PALMSTEAD" onClick={()=>window.dispatchEvent(new Event("palmstead:open-global-search"))}><Search size={18}/></button><AnnouncementsBell/><ThemeSwitcher/><AccountSwitcher/></>}
    news={<HomeCompanyNews mode="vision"/>}
    metrics={metrics}
    welcome={<VisionWelcome name={profile?.name?.trim()||"PALMSTEAD"}/>}
    satisfaction={<VisionSatisfaction viewer={viewer}/>}
    pipeline={<VisionPipeline manager={viewer.role==="manager"}/>}
    sales={<VisionSales staffKey={viewer.active?viewer.staffKey:""} manager={viewer.role==="manager"}/>}
    activeUsers={<VisionPresence viewerKey={viewer.active?viewer.staffKey:""}/>}
    operations={<VisionOperations active={viewer.active} manager={viewer.role==="manager"} staffKey={viewer.staffKey} name={profile?.name||"Me"}/>}
    upcomingVisits={<VisionUpcomingVisits staffKey={viewer.active?viewer.staffKey:""} manager={viewer.role==="manager"}/>}
    bannerMap={viewer.active&&viewer.staffKey?<BannerOverview mapFirst/>:undefined}
    supportingPanels={missionStaff&&<HomeMissionsOperations staffKey={missionStaff} questHabit/>}
    />;
}
