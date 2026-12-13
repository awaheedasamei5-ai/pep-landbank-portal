"use client";
import { Search } from "lucide-react";
import { SidebarTrigger, useSidebar } from "@/components/ui/sidebar";
import { usePreferencesStore } from "@/stores/preferences/preferences-provider";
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
import { PersonalCallMission } from "../questhabit/personal-call-mission";
import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { monthHomeDateScope } from "./reference-period";
import { VisionMonthControl } from "./vision-month-control";
import { isWorkspaceEnabled } from "@/webnext/shared/lib/scopedEngagementRead";
import { HomeMissionsOperations, useHomeMissionsViewer, useMissionsDay } from "../home-missions-operations";
import { BannerOverview } from "../banner-overview";
import { HomeCompanyNews } from "../home-company-news";
import styles from "./vision-home-layout.module.css";

export function VisionHomePreview() {
  const profile=useAuthStore(s=>s.profile);
  const { isMobile, open, openMobile }=useSidebar();
  const sidebarCollapsible=usePreferencesStore(s=>s.values.sidebar_collapsible);
  const showSidebarFallback=isMobile||(!open&&sidebarCollapsible==="offcanvas");
  function focusOpenedSidebar(){
    if(!isMobile){
      window.requestAnimationFrame(()=>document.querySelector<HTMLButtonElement>("[data-overview-sidebar-toggle]")?.focus({preventScroll:true}));
    }
  }
  const viewer={active:profile?.active===true,role:profile?.role==="manager"?"manager" as const:"agent" as const,staffKey:profile?.key??""};
  const missionStaff=useHomeMissionsViewer();
  const day=useMissionsDay();
  const params=useSearchParams();
  const requested=params.get("homeMonth")??"";
  const reporting=monthHomeDateScope(requested,day);
  const metrics=useVisionMetrics(viewer,reporting,day);
  const [motionPaused,setMotionPaused]=useState(false);
  function selectMonth(value:string){
    const q=new URLSearchParams(params.toString());
    if(value)q.set("homeMonth",value);else q.delete("homeMonth");
    window.history.replaceState(null,"","/dashboard/default"+(q.size?"?"+q.toString():""));
  }
  const showCall=profile?.active===true&&!!profile.key&&isWorkspaceEnabled("staff",profile);
  return <VisionHomeLayout
    motionPaused={motionPaused}
    sidebarToggle={showSidebarFallback&&<SidebarTrigger data-vision-sidebar-open="" aria-label="Open sidebar" aria-expanded={isMobile?openMobile:open} title="Open sidebar" onClick={focusOpenedSidebar}/> }
    headerActions={<><button type="button" className={styles.navSearch} aria-label="Search" onClick={()=>window.dispatchEvent(new Event("palmstead:open-global-search"))}><Search size={16} aria-hidden="true"/><span>Search</span></button><div className={styles.navUtilities}><AnnouncementsBell/><ThemeSwitcher/><div className={styles.navAccount}><AccountSwitcher/></div></div></>}
    headerShortcuts={<div className={styles.shortcuts} data-with-call={showCall||undefined}>{showCall&&profile?.key&&<PersonalCallMission key={profile.key} staffKey={profile.key} day={day}/>}<VisionMonthControl today={day} selected={reporting?requested:""} onChange={selectMonth}/></div>}
    news={<HomeCompanyNews mode="vision" motionPaused={motionPaused}/>}
    metrics={metrics}
    welcome={<VisionWelcome name={profile?.name?.trim()||"PALMSTEAD"}/>}
    satisfaction={<VisionSatisfaction viewer={viewer}/>}
    pipeline={<VisionPipeline active={viewer.active} manager={viewer.role==="manager"}/>}
    sales={<VisionSales staffKey={viewer.active?viewer.staffKey:""} manager={viewer.role==="manager"} reporting={reporting} motionPaused={motionPaused} today={day}/>}
    activeUsers={<VisionPresence viewerKey={viewer.active?viewer.staffKey:""}/>}
    operations={<VisionOperations active={viewer.active} manager={viewer.role==="manager"} staffKey={viewer.staffKey} name={profile?.name||"Me"} missions={missionStaff&&<HomeMissionsOperations staffKey={missionStaff} questHabit/>}/>}
    upcomingVisits={<VisionUpcomingVisits staffKey={viewer.active?viewer.staffKey:""} manager={viewer.role==="manager"}/>}
    bannerMap={viewer.active&&viewer.staffKey?<BannerOverview key={viewer.staffKey} mapFirst/>:undefined}
    supportingPanels={<footer className={styles.motionFooter}><button type="button" aria-pressed={motionPaused} onClick={()=>setMotionPaused(v=>!v)}>{motionPaused?"Resume dashboard motion":"Pause dashboard motion"}</button></footer>}
    />;
}
