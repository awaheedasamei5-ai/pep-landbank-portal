"use client";

import { Search } from "lucide-react";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useAuthStore } from "@/stores/auth/auth-store";
import { MetricCards } from "./metric-cards";
import { PerformanceOverview } from "./performance-overview";
import { ReferencePeriodPicker } from "./reference-period-picker";
import { SubscriberOverview } from "./subscriber-overview";
import { WorkspaceHome } from "./workspace-home";
import reference from "./reference-home.module.css";

const ghanaDate = new Intl.DateTimeFormat("en-GH",{timeZone:"Africa/Accra",weekday:"short",day:"numeric",month:"short"});

export function HomeWorkspace() {
  const name=useAuthStore(s=>s.profile?.name)?.trim().split(/\s+/)[0] || "there";
  return <div data-palmstead-single-home className={`${reference.workspace} ${reference.singleHome}`}>
    <header className={reference.singleToolbar}>
      <SidebarTrigger aria-label="Toggle sidebar" className={reference.homeMenu} />
      <button type="button" className={reference.searchPill} aria-label="Search Palmstead"
        onClick={()=>window.dispatchEvent(new Event("palmstead:open-global-search"))}>
        <Search size={17} aria-hidden="true"/> <span>Search</span>
      </button>
      <time className={reference.searchDate}>Today, {ghanaDate.format(new Date())}</time>
    </header>
    <div className={reference.singleGreeting}>
      <h1 className={reference.greeting}>Hello, {name}! <span aria-hidden="true" className={`${reference.waveHand} ${reference.emojiWave}`}>👋</span></h1>
      <ReferencePeriodPicker />
    </div>
    <div className={reference.featureGrid}><MetricCards /><PerformanceOverview /></div>
    <div className={reference.singleLower}><WorkspaceHome /><SubscriberOverview /></div>
  </div>;
}
