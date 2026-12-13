"use client";

// Orbyn Home Card/Progress primitives with the existing QuestHabit data and actions.
import { type ReactNode, useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronRight, Circle, ListTodo } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import "./home.css";
import layout from "./plan-streak.module.css";
import { operationDaySummary } from "./operation-streak-state";

export type MissionTask = { id: string; title: string; status: "open" | "done"; start?: string | null; end?: string | null };
export type MissionDay = { total: number; done: number; tasks: MissionTask[] };
const schedule = "/dashboard/operations?view=schedule";
type Props = {
  day: string; view?: MissionDay; unavailable: boolean; upcoming?: number; upcomingError: boolean;
  retry: () => void; retryUpcoming: () => void; deadline?: string; deadlineError: boolean; retryDeadline: () => void;
  submitPlan?: ReactNode; planStreak?: ReactNode; satisfaction?: ReactNode;
};

// SVG stroke-draw interaction adapted from Eased UI Checkbox (MIT):
// https://github.com/easedui/ui/blob/main/src/registry/eased/checkbox/checkbox.tsx
function TaskMark({ done }:{done:boolean}) {
  const prev=useRef(done);
  const path=useRef<SVGPathElement>(null);
  useEffect(()=>{
    const justCompleted=done&&!prev.current;
    prev.current=done;
    if(!justCompleted||matchMedia("(prefers-reduced-motion: reduce)").matches||path.current?.closest("[data-vision-motion-paused]")||!path.current?.animate) return;
    const motion=path.current.animate([{strokeDashoffset:"1"},{strokeDashoffset:"0"}],{duration:200,easing:"ease-out"});
    return ()=>motion.cancel();
  },[done]);
  return done?<svg viewBox="0 0 16 16" className="size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true">
    <path ref={path} d="M3.1 8.4 6.4 11.5 13.1 4.8" pathLength="1" strokeDasharray="1" strokeDashoffset="0" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none"/>
  </svg>:<Circle className="size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>;
}

export function QuestHabitMissions({ day, view, unavailable, upcoming, upcomingError, retry, retryUpcoming, deadline, deadlineError, retryDeadline, submitPlan, planStreak, satisfaction }: Props) {
  const [expanded,setExpanded]=useState(false);
  const visible=expanded?view?.tasks??[]:view?.tasks.slice(0,3)??[];
  const hiddenCount=Math.max(0,(view?.tasks.length??0)-3);
  const summary = operationDaySummary(view);
  const pct = summary?.total ? summary.complete ? 100 : Math.floor(100 * summary.done / summary.total) : 0;
  return <section className="space-y-2" aria-labelledby="home-missions-title">
    <h2 id="home-missions-title" className="text-base font-semibold">Today’s Missions</h2>
    <div className={`grid auto-rows-auto gap-2.5 sm:gap-4 ${satisfaction ? "grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(11rem,13.5rem)_minmax(0,1fr)]" : "sm:grid-cols-2"}`}>
      <div className={layout.pair} data-with-streak={Boolean(planStreak) || undefined}>
      <Card role="region" aria-label="Today’s focus" className="qh-staff-missions qh-compact-focus min-w-0 gap-2 py-0 shadow-none">
        <CardHeader className={`${layout.focusHeader} px-3 pt-3 sm:px-4`}>
          <CardTitle className={layout.focusTitle}>
            <CalendarDays className="size-4 shrink-0 text-violet-700 dark:text-violet-200" aria-hidden="true" />
            Today’s Focus
          </CardTitle>
          {deadlineError ? <button type="button" className={layout.cutoff} onClick={retryDeadline}>Retry cutoff</button> :
            deadline && <span className={layout.cutoff} aria-label={`Plan deadline: ${deadline} Ghana time`}>{deadline}</span>}
        </CardHeader>
        <CardContent className={`${layout.focusBody} px-3 pb-3 sm:px-4`}>
          <div className="min-w-0 space-y-1">
          {summary ? <p className="leading-tight">
            <strong className="text-xl tracking-tight tabular-nums">{summary.done}/{summary.total}</strong>
            <span className="ml-1 text-xs text-muted-foreground">done</span>
          </p> : <p className="text-xs text-muted-foreground" role="status">{unavailable || view ? "Tasks unavailable" : "Checking tasks…"}</p>}
          {summary&&<div className="qh-compact-progress" role={summary.total>0?"progressbar":undefined} aria-label={summary.total>0?"Today's task progress":undefined} aria-valuemin={summary.total>0?0:undefined} aria-valuemax={summary.total||undefined} aria-valuenow={summary.total>0?summary.done:undefined}><span className={layout.focusProgress} style={{ width: pct+"%" }}/></div>}
          </div>
          {submitPlan && <div className={layout.focusAction}>{submitPlan}</div>}
        </CardContent>
      </Card>
      {planStreak}
      </div>
      {satisfaction}
      <Card role="region" aria-labelledby="home-compact-tasks-title" className={`min-w-0 gap-2 py-0 shadow-none ${satisfaction?"col-span-2 lg:col-span-1":""}`}>
        <CardHeader className="px-3 pt-3 sm:px-4">
          <CardTitle id="home-compact-tasks-title" className="flex items-center gap-2 text-sm font-semibold">
            <ListTodo className="size-4 text-violet-700 dark:text-violet-200" aria-hidden="true"/>
            Daily tasks
          </CardTitle>
        </CardHeader>
        <CardContent className="px-3 pb-3 sm:px-4">
          {unavailable ? <p className="text-xs text-muted-foreground" role="status">Couldn’t load today’s tasks. <button type="button" className="underline" onClick={retry}>Retry</button></p> :
            !view ? <p className="text-xs text-muted-foreground" role="status">Loading tasks…</p> :
            !view.total ? <p className="text-xs text-muted-foreground">No tasks scheduled today.</p> :
              <div className="qh-notebook">
                <ul id="home-compact-task-list" aria-label="My scheduled tasks">
                  {visible.map(task=><li key={task.id} data-done={task.status==="done"}><Link prefetch={false}
                    className="qh-notebook-line"
                    href={`${schedule}&${new URLSearchParams({todo:task.id,date:day})}`} title={task.title}>
                    <TaskMark done={task.status==="done"}/>
                    <span className="sr-only">{task.status==="done"?"Completed":"Open"}: </span>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-medium">{task.title}</span>
                      <span className="block text-[11px] text-muted-foreground">{task.start&&task.end?`${task.start.slice(0,5)}–${task.end.slice(0,5)}`:"Time not set"}</span>
                    </span>
                    <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true"/>
                  </Link></li>)}
                </ul>
                {hiddenCount>0&&<button type="button" aria-expanded={expanded} aria-controls="home-compact-task-list"
                  className="min-h-11 px-2 text-xs font-medium text-primary underline-offset-4 hover:underline"
                  onClick={()=>setExpanded(open=>!open)}>{expanded?"Show fewer tasks":`Show ${hiddenCount} more ${hiddenCount===1?"task":"tasks"}`}</button>}
              </div>}
          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2">
            <Link href={schedule} prefetch={false} className="inline-flex min-h-10 items-center gap-1 text-xs font-medium text-violet-700 hover:underline dark:text-violet-200">
              {view?.total?"Open My Schedule":"Plan today"}<ChevronRight className="size-3" aria-hidden="true" />
            </Link>
            {upcomingError?<button type="button" className="min-h-10 text-xs underline" onClick={retryUpcoming}>Retry upcoming</button>:
              upcoming!==undefined&&upcoming>0&&<span className="text-[11px] text-muted-foreground">{upcoming} upcoming</span>}
          </div>
        </CardContent>
      </Card>
    </div>
  </section>;
}

