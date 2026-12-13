"use client";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { useEffect, useState } from "react";
import { homeOpenTaskCountKey, readHomeOpenTaskCount } from "./home-task-count";
import { homeGhanaDay } from "./reference-period";
import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { Card,CardContent,CardDescription,CardHeader,CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { MilestoneList, type UserMilestone } from "@/components/adoption/milestone-list";

import { useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useSessionStore } from "@/webnext/auth/useSessionStore";
import { QuestHabitMissions, type MissionTask } from "./questhabit/missions";
import { OperationStreak } from "./questhabit/confirmed-plan-streak";
import { StaffPlanReceipt } from "./questhabit/staff-plan-receipt";
export function useHomeMissionsViewer(){
  const profile=useAuthStore(s=>s.profile);
  const demo=useSessionStore(s=>s.demoMode);
  const access=useNavigationAccess(profile?.key,profile?.role==="manager"&&profile.active===true);
  return !demo && profile?.role==="agent" && profile.active===true && access.isSuccess && !access.isPaused &&
    access.data?.["operations.todos.view"]===true ? profile.key : undefined;
}

const MAX_DAY_TASKS=200;
export function useMissionsDay(){
  const [day,setDay]=useState(homeGhanaDay);
  useEffect(()=>{
    let timer:number|undefined;
    const refresh=()=>{
      window.clearTimeout(timer);
      const now=new Date();
      const current=homeGhanaDay(now);
      setDay(current);
      if(document.visibilityState!=="visible")return;
      // Africa/Accra is UTC; update on the date boundary and recheck on return.
      const next=Date.parse(current+"T00:00:00Z")+86_400_000;
      timer=window.setTimeout(refresh,Math.max(250,next-now.getTime()));
    };
    refresh();
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("focus",refresh);
    return ()=>{
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange",refresh);
      window.removeEventListener("focus",refresh);
    };
  },[]);
  return day;
}

export function HomeMissionsOperations({staffKey,questHabit=false,satisfaction}:{staffKey:string;questHabit?:boolean;satisfaction?:React.ReactNode}){
  const day=useMissionsDay();
  const deadline=useQuery({
    queryKey:["home-staff-plan-deadline",staffKey,day],
    enabled:questHabit,
    retry:false,
    staleTime:60_000,
    queryFn:async ({signal})=>{
      const {data,error}=await requireSupabase().rpc("read_staff_plan_deadline").abortSignal(signal);
      if(error||data?.day!==day||typeof data?.cutoff!=="string"||!/^([01]\d|2[0-3]):[0-5]\d$/.test(data.cutoff))
        throw new Error("The plan deadline could not be verified.");
      const [hours,minutes]=data.cutoff.split(":").map(Number);
      return `${hours%12||12}:${String(minutes).padStart(2,"0")} ${hours<12?"a.m.":"p.m."}`;
    }
  });
  const q=useQuery({
    queryKey:["myTodos","home-missions-operations",staffKey,day,questHabit?"named":"counts"],
    retry:false,
    queryFn:async ({signal})=>{
      const rows=requireSupabase().from("op_todos");
      const selection=questHabit?rows.select("id,status,assigned_to,item_date,title,start_time,end_time",{count:"exact"}):
        rows.select("id,status,assigned_to,item_date",{count:"exact"});
      const {error,data,count}=await selection.eq("assigned_to",staffKey).eq("item_date",day)
        .in("status",["open","done"]).order("id").range(0,MAX_DAY_TASKS-1).abortSignal(signal);
      if(error||!Array.isArray(data)||count!==data.length||
        data.some(row=>typeof row.id!=="string"||row.assigned_to!==staffKey||row.item_date!==day||!["open","done"].includes(row.status))||
        new Set(data.map(row=>row.id)).size!==data.length)throw new Error("Today’s tasks could not be verified.");
      const tasks:MissionTask[]=questHabit?data.map<MissionTask>(row=>({
        id:row.id,
        title:"title" in row&&typeof row.title==="string"&&row.title.trim()?row.title.trim():"Untitled task",
        status:row.status==="done"?"done":"open",
        start:"start_time" in row&&typeof row.start_time==="string"?row.start_time:null,
        end:"end_time" in row&&typeof row.end_time==="string"?row.end_time:null,
      })).sort((a,b)=>(a.start??"99:99").localeCompare(b.start??"99:99")||a.id.localeCompare(b.id)):[];
      return {total:data.length,done:data.filter(row=>row.status==="done").length,tasks};
    }
  });
  const start=Date.parse(day+"T00:00:00Z");
  const scope={staffKey,start:homeGhanaDay(new Date(start+86_400_000)),until:homeGhanaDay(new Date(start+6*86_400_000))};
  const upcoming=useQuery({
    queryKey:homeOpenTaskCountKey(scope),
    queryFn:({signal})=>readHomeOpenTaskCount(requireSupabase(),scope,signal),
    retry:false,
    refetchInterval:15_000,
  });
  const view=q.isSuccess&&!q.isPaused?q.data:undefined;
  const milestones:UserMilestone[]=view?[
    {id:"plan",name:"Today’s schedule",description:view.total?view.total+" scheduled today":"No tasks scheduled for today",achievedAt:view.total?day:null,trigger:"metric"},
    {id:"complete",name:"Task status",description:view.done+" of "+view.total+" marked done",achievedAt:view.total>0&&view.total===view.done?day:null,trigger:"metric"},
  ]:[];
  if(questHabit) return <QuestHabitMissions key={`${staffKey}:${day}`} day={day} view={view} unavailable={q.isError||q.isPaused}
    upcoming={upcoming.isSuccess&&!upcoming.isPaused?upcoming.data:undefined} upcomingError={upcoming.isError||upcoming.isPaused}
    retry={()=>void q.refetch()} retryUpcoming={()=>void upcoming.refetch()}
    deadline={deadline.isSuccess&&!deadline.isPaused?deadline.data:undefined}
    deadlineError={deadline.isError||deadline.isPaused} retryDeadline={()=>void deadline.refetch()}
    planStreak={<OperationStreak staffKey={staffKey} day={day} today={view} unavailable={q.isError||q.isPaused} />}
    satisfaction={satisfaction}
    submitPlan={<StaffPlanReceipt key={staffKey+":"+day} staffKey={staffKey} day={day} />}/>;
  return <Card aria-labelledby="home-missions-title" className="min-w-0 gap-3 border-primary/20">
    <CardHeader className="bg-primary/5">
      <CardTitle id="home-missions-title">Today’s Missions</CardTitle>
      <CardDescription>My Schedule · {day} Ghana time</CardDescription>
    </CardHeader>
    <CardContent className="grid gap-3">
      {view?<MilestoneList milestones={milestones} badgeSize="sm"/>:q.isError||q.isPaused
        ?<p role="status" className="text-sm">Today’s tasks could not be verified. <button type="button" className="underline" onClick={()=>void q.refetch()}>Retry</button></p>
        :<p role="status" className="text-sm">Checking today’s tasks…</p>}
      {upcoming.isError||upcoming.isPaused
        ? <p role="status" className="text-sm text-muted-foreground">Upcoming tasks could not be verified. <button type="button" className="underline" onClick={()=>void upcoming.refetch()}>Retry upcoming</button></p>
        : upcoming.isSuccess
          ? <p className="text-sm text-muted-foreground">{upcoming.data===0?"No open tasks in the next 6 days":`${upcoming.data} open ${upcoming.data===1?"task":"tasks"} in the next 6 days`}</p>
          : <p role="status" className="text-sm text-muted-foreground">Checking upcoming tasks…</p>}
      <Button asChild variant="outline" className="w-fit"><Link href="/dashboard/operations?view=schedule">{view?.total===0?"Plan today":"Open My Schedule"}</Link></Button>
    </CardContent>
  </Card>;
}
