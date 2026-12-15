"use client";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { ArrowUpRight, CalendarDays, MapPin } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { useAuthStore } from "@/stores/auth/auth-store";
import { requireSupabase } from "@/lib/supabase.client";
import { homeOpenTaskCountKey, readHomeOpenTaskCount } from "./home-task-count";
import { getSupabaseClient } from "@/webnext/data/client";
import { homeUpcomingVisitCountKey, homeUpcomingVisitRowsKey, readHomeUpcomingVisitCount, readHomeUpcomingVisitRows } from "./home-visit-count";
import { homeUpcomingVisitsHref, homeUpcomingVisitsWindow } from "@/webnext/features/site-visits/lib/upcomingVisitWindow";
import { useSessionStore } from "@/webnext/auth/useSessionStore";
import { getDataSource } from "@/webnext/data/source";
import { useGhanaBusinessDay } from "@/webnext/shared/hooks/useGhanaBusinessDay";
import { HomeMissionsOperations } from "./home-missions-operations";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";

export function WorkspaceHome({missionsInHeader=false,placement="all"}:{missionsInHeader?:boolean; placement?:"all"|"schedule"|"visits"}={}) {
  const [showVisitRows,setShowVisitRows]=useState(false);
  const profile=useAuthStore(s=>s.profile);
  const isManager=profile?.role==="manager" && profile.active===true;
  const access=useNavigationAccess(profile?.key,isManager);
  const canViewSchedule=isManager||access.data?.["operations.todos.view"]===true||access.data?.["operations.meetings.view"]===true;
  const start=useGhanaBusinessDay();
  const {until}=homeUpcomingVisitsWindow(start);
  const demo=useSessionStore(s=>s.demoMode);
  const showMissions=!demo && profile?.active===true && !isManager && access.isSuccess && !access.isPaused && access.data?.["operations.todos.view"]===true;
  const showSchedule=placement!=="visits";
  const showVisits=placement!=="schedule";
  const taskScope={staffKey:canViewSchedule?profile?.key??"":"",start,until};
  const schedule=useQuery({
    queryKey:homeOpenTaskCountKey(taskScope),
    enabled:showSchedule&&!!taskScope.staffKey&&!showMissions,
    queryFn:({ signal })=>readHomeOpenTaskCount(requireSupabase(),taskScope,signal),
    refetchInterval:15_000,
  });
  const visitScope={agentKey:profile?.key??"",allVisible:isManager,start,until};
  const visits=useQuery({
    queryKey:homeUpcomingVisitCountKey(visitScope,demo),
    enabled:showVisits&&!!visitScope.agentKey,
    queryFn:async ({ signal })=>{
      if (demo) {
        const ds=getDataSource(true).siteVisits;
        const sample=isManager?await ds.listAll():await ds.listForAgent(visitScope.agentKey);
        return sample.filter(v=>!v.deletedAt&&v.attended===null&&v.visitDate>=start&&v.visitDate<=until&&v.status.toLowerCase()!=="cancelled").length;
      }
      const db=getSupabaseClient();
      if (!db) throw new Error("Site Visits is not connected.");
      return readHomeUpcomingVisitCount(db,visitScope,signal);
    },
  });
  const visitRows=useQuery({
    queryKey:homeUpcomingVisitRowsKey(visitScope,demo),
    enabled:showVisits&&showVisitRows&&!!visitScope.agentKey,
    queryFn:async ({signal})=>{
      if(demo){
        const ds=getDataSource(true).siteVisits;
        const sample=isManager?await ds.listAll():await ds.listForAgent(visitScope.agentKey);
        return sample.filter(v=>!v.deletedAt&&v.attended===null&&v.visitDate>=start&&v.visitDate<=until&&v.status.toLowerCase()!=="cancelled")
          .sort((a,b)=>a.visitDate.localeCompare(b.visitDate)||String(a.visitTime??"").localeCompare(String(b.visitTime??""))||a.id.localeCompare(b.id))
          .slice(0,7).map(v=>({id:v.id,name:v.name,site:v.site,date:v.visitDate,time:String(v.visitTime??"").slice(0,5)}));
      }
      const db=getSupabaseClient();
      if(!db) throw new Error("Site Visits is not connected.");
      return readHomeUpcomingVisitRows(db,visitScope,signal);
    },
  });
  const taskCount=schedule.isSuccess?schedule.data:null;
  const visitCount=visits.isSuccess?visits.data:null;
  const tiles=[
    { ready:showSchedule&&canViewSchedule&&!showMissions, id:"tasks", title:"Today and next", icon:CalendarDays, value:taskCount, href:"/dashboard/operations?view=schedule", action:"Open schedule", error:schedule.isError||schedule.isPaused },
    { ready:showVisits&&!!profile?.key, id:"visits", title:"Site visits", icon:MapPin, value:visitCount, href:homeUpcomingVisitsHref, action:"Open upcoming visits", error:visits.isError||visits.isPaused },
  ];
  return <>{showSchedule&&showMissions&&!missionsInHeader&&profile?.key&&<HomeMissionsOperations staffKey={profile.key}/>} {tiles.filter(tile => tile.ready).map(({ id, title, icon: Icon, value, href, action, error }) => (
    <Card key={id} aria-labelledby={`home-service-${id}`} className={`min-w-0 gap-0 border pt-0 shadow-none ${id==="visits"?"min-h-48":""}`}>
      <CardHeader className="border-b border-blue-100/80 bg-linear-to-r from-blue-50 to-blue-50/30 px-4 pt-2.5 [.border-b]:pb-2.5 dark:border-blue-400/15 dark:from-blue-500/15 dark:to-blue-500/5">
        <CardTitle id={`home-service-${id}`} className="flex items-center gap-2 text-sm font-medium">
          <span className="grid size-8 shrink-0 place-items-center rounded-md border border-blue-200/80 bg-card/80 text-blue-700 dark:border-blue-400/25 dark:bg-blue-400/10 dark:text-blue-300"><Icon size={16} aria-hidden="true" /></span>
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="px-4 py-3">
        {error ? <p role="status" className="text-sm text-muted-foreground">Count unavailable</p> :
          value===null ? <p role="status" className="text-sm text-muted-foreground">Loading…</p> :
          <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <strong className="text-3xl leading-none font-semibold tracking-tight tabular-nums">{value}</strong>
            <span className="text-sm text-muted-foreground">{id==="tasks" ? (value===1?"upcoming task":"upcoming tasks") : (value===1?"upcoming visit in the next 7 days":"upcoming visits in the next 7 days")}</span>
          </p>}
        {id==="visits"&&<div className="mt-3">
          <Button type="button" variant="outline" className="min-h-11" aria-expanded={showVisitRows} aria-controls="home-upcoming-visits"
            onClick={()=>setShowVisitRows(open=>!open)}>{showVisitRows?"Hide upcoming visits":"Show upcoming visits"}</Button>
          <div id="home-upcoming-visits" hidden={!showVisitRows} className="mt-2">
            {showVisitRows&&(visitRows.isError||visitRows.isPaused?<p role="status" className="text-sm text-muted-foreground">Upcoming visits unavailable. <button type="button" onClick={()=>void visitRows.refetch()} className="min-h-11 underline">Retry</button></p>:
              !visitRows.isSuccess?<p role="status" className="text-sm text-muted-foreground">Loading upcoming visits…</p>:
              visitRows.data.length===0?<p className="text-sm text-muted-foreground">No upcoming visits in the next 7 days.</p>:
              <><ul className="divide-y rounded-lg border px-3">{visitRows.data.map(v=><li key={v.id}>
                <Link href={`/dashboard/site-visits/${encodeURIComponent(v.id)}`} className="block min-h-11 py-2 text-sm hover:underline">
                  <span className="block break-words font-medium">{v.name}</span>
                  <span className="text-xs text-muted-foreground">{v.date}{v.time?` · ${v.time}`:""}{v.site?` · ${v.site}`:""}</span>
                </Link></li>)}</ul>
                {typeof value==="number"&&value>visitRows.data.length&&<p className="mt-2 text-xs text-muted-foreground">Showing the first {visitRows.data.length} of {value} visits.</p>}</>)}
          </div>
        </div>}
      </CardContent>
      <CardFooter className="mt-auto border-t px-4 py-0.5">
        <Link href={href} className="flex min-h-11 w-full items-center justify-between gap-2 rounded-sm text-sm font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
          {action}<ArrowUpRight size={15} aria-hidden="true" />
        </Link>
      </CardFooter>
    </Card>
  ))}</>;
}

