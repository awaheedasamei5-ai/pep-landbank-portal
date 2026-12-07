"use client";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ArrowUpRight, Check, MapPin } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useMySchedule } from "../../operations/_components/use-my-schedule";
import { useSiteVisits } from "@/webnext/features/site-visits/hooks/useSiteVisits";
import { useSessionStore } from "@/webnext/auth/useSessionStore";
import { getDataSource } from "@/webnext/data/source";
import { homeGhanaDay } from "./reference-period";
import { ReferenceWave } from "./reference-wave";
import reference from "./reference-home.module.css";

function nextWeek(start:string) {
  const date=new Date(start+"T00:00:00Z");
  date.setUTCDate(date.getUTCDate()+6);
  return date.toISOString().slice(0,10);
}

export function WorkspaceHome() {
  const profile=useAuthStore(s=>s.profile);
  const isManager=profile?.role==="manager" && profile.active===true;
  const access=useNavigationAccess(profile?.key,isManager);
  const canViewSchedule=isManager||access.data?.["operations.todos.view"]===true||access.data?.["operations.meetings.view"]===true;
  const start=homeGhanaDay();
  const until=nextWeek(start);
  const schedule=useMySchedule(canViewSchedule?profile?.key:undefined,start,until);
  const personal=useSiteVisits({enabled:!!profile?.key&&!isManager});
  const demo=useSessionStore(s=>s.demoMode);
  const team=useQuery({
    queryKey:["siteVisitsAll"],
    enabled:!!profile?.key&&isManager,
    queryFn:()=>getDataSource(demo).siteVisits.listAll(),
  });
  const visits=isManager?team:personal;
  const taskCount=schedule.isSuccess?(schedule.data??[]).filter(item=>item.status==="open").length:null;
  const visitCount=visits.isSuccess?(visits.data??[]).filter(v=>!v.deletedAt&&v.visitDate>=start&&v.visitDate<=until&&v.status.toLowerCase()!=="cancelled").length:null;
  const tiles=[
    { ready:canViewSchedule, id:"tasks", title:"Today and next", icon:Check, value:taskCount, href:"/dashboard/operations?view=schedule", action:"View schedule", error:schedule.isError },
    { ready:!!profile?.key, id:"visits", title:"Site visits", icon:MapPin, value:visitCount, href:"/dashboard/site-visits", action:"View site visits", error:visits.isError },
  ];
  return <>{tiles.filter(t=>t.ready).map(({id,title,icon:Icon,value,href,action,error})=>(
    <section key={id} className={reference.compactService} aria-labelledby={`home-service-${id}`}>
      {id==="visits"&&<ReferenceWave />}
      <span className={reference.serviceIcon}><Icon size={18} aria-hidden="true"/></span>
      <div className={reference.compactServiceBody}>
        <p className={reference.serviceMeasure}><strong data-ready={value!==null||undefined}>{value===null?"—":value}</strong>
          <span id={`home-service-${id}`} className="sr-only">{title}</span><span>{id==="tasks"?(value===1?"task":"tasks"):(value===1?"site visit":"site visits")}</span></p>
        {error?<p role="status" className={reference.serviceFoot}>Couldn’t load the count</p>:
          <Link href={href} className={reference.serviceFoot}>
            <span className={reference.serviceAccent}>{action.split(" ")[0]}</span> {action.split(" ").slice(1).join(" ")} <ArrowUpRight size={13} aria-hidden="true"/>
          </Link>}
      </div>
    </section>
  ))}</>;
}
