"use client";

// Orbyn Home Card/Progress primitives with the existing QuestHabit data and actions.
import type { ReactNode } from "react";
import { CalendarDays, Check, ChevronRight, Circle, ListTodo } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import "./home.css";

export type MissionTask = { id: string; title: string; status: "open" | "done" };
export type MissionDay = { total: number; done: number; tasks: MissionTask[] };
const schedule = "/dashboard/operations?view=schedule";
type Props = {
  day: string; view?: MissionDay; unavailable: boolean; upcoming?: number; upcomingError: boolean;
  retry: () => void; retryUpcoming: () => void; deadline?: string; deadlineError: boolean; retryDeadline: () => void;
  submitPlan?: ReactNode; planStreak?: ReactNode; satisfaction?: ReactNode;
};

export function QuestHabitMissions({ day, view, unavailable, upcoming, upcomingError, retry, retryUpcoming, deadline, deadlineError, retryDeadline, submitPlan, planStreak, satisfaction }: Props) {
  const pct = view?.total ? Math.round(100 * view.done / view.total) : 0;
  return <section className="space-y-2" aria-labelledby="home-missions-title">
    <h2 id="home-missions-title" className="text-base font-semibold">Today’s Missions</h2>
    <div className={`grid auto-rows-auto gap-2.5 sm:gap-4 ${satisfaction ? "grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(11rem,13.5rem)_minmax(0,1fr)]" : "sm:grid-cols-2"}`}>
      <Card role="region" aria-label="Today’s focus" className="qh-staff-missions qh-compact-focus min-w-0 gap-2 py-0 shadow-none">
        <CardHeader className="px-3 pt-3 sm:px-4">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <CalendarDays className="size-4 shrink-0 text-violet-700 dark:text-violet-200" aria-hidden="true" />
            Today’s Focus
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 px-3 pb-3 sm:px-4">
          {view ? <p className="leading-tight">
            <strong className="text-xl tracking-tight tabular-nums sm:text-2xl">{view.done}/{view.total}</strong>
            <span className="ml-1 text-xs text-muted-foreground">done</span>
          </p> : <p className="text-xs text-muted-foreground" role="status">{unavailable?"Tasks unavailable":"Checking tasks…"}</p>}
          {view&&view.total>0&&<div className="qh-compact-progress" role="progressbar" aria-label="Today's task progress" aria-valuemin={0} aria-valuemax={view.total} aria-valuenow={view.done}><span style={{ width: pct+"%" }}/></div>}
          {deadlineError ? <button type="button" className="qh-inline text-xs" onClick={retryDeadline}>Retry cutoff</button> :
            deadline&&<p className="text-xs text-muted-foreground">Plan by <strong className="font-semibold text-foreground">{deadline}</strong></p>}
          <div className="qh-compact-submit">{submitPlan}</div>
          {planStreak}
        </CardContent>
      </Card>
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
              <ul className="divide-y" aria-label="My scheduled tasks">
                {view.tasks.map(task=><li key={task.id}><Link prefetch={false}
                  className="flex min-h-10 min-w-0 items-center gap-2 rounded-sm text-xs hover:underline focus-visible:outline-2"
                  href={`${schedule}&${new URLSearchParams({todo:task.id,date:day})}`} title={task.title}>
                  {task.status==="done"?<Check className="size-3.5 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true"/>:<Circle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true"/>}
                  <span className="sr-only">{task.status==="done"?"Completed":"Open"}: </span>
                  <span className="min-w-0 flex-1 truncate">{task.title}</span>
                  <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true"/>
                </Link></li>)}
              </ul>}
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
