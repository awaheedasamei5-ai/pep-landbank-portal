"use client";

// The card, profile row, bar, and quest row markup follow QuestHabit (MIT).
// Only PALMSTEAD's verified Operations values are passed to this view.
import type { ReactNode } from "react";
import { CalendarDays, ChevronRight, Check, CircleHelp, Flame } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import "./home.css";

export type MissionTask = {id:string;title:string;status:"open"|"done"};
export type MissionDay = {total:number;done:number;tasks:MissionTask[]};
const schedule = "/dashboard/operations?view=schedule";
export function QuestHabitMissions({day,view,unavailable,upcoming,upcomingError,retry,retryUpcoming,loggedCalls,deadline,deadlineError,retryDeadline,submitPlan,planStreak}:{
  day:string;view?:MissionDay;unavailable:boolean;upcoming?:number;upcomingError:boolean;
  retry:()=>void;retryUpcoming:()=>void;loggedCalls?:ReactNode;deadline?:string;deadlineError?:boolean;retryDeadline?:()=>void;submitPlan?:ReactNode;planStreak?:ReactNode;
}) {
  const pct=view?.total?Math.round(100*view.done/view.total):0;
  const label=new Intl.DateTimeFormat("en-GH",{weekday:"long",day:"numeric",month:"short",timeZone:"Africa/Accra"})
    .format(new Date(day+"T00:00:00Z"));
  return <section className="qh-staff-missions" aria-labelledby="home-missions-title">
    <div className="qh-heading">
      <div><p className="eyebrow">Operations Tracker</p><h2 id="home-missions-title">Today’s Missions</h2></div>
      <p className="small muted">{label} · Ghana time</p>
    </div>
    <div className="grid qh-main">
      <div className="card profile-card qh-summary">
        <div className="profile-row">
          <span className="big-avatar" aria-hidden="true"><Flame className="green" size={23}/></span>
          <div className="min-w-0"><p className="eyebrow">Today’s focus</p>
            {view?<strong>{view.done}/{view.total} complete</strong>:<p className="muted text-sm">{unavailable?"Tasks unavailable":"Checking today’s tasks…"}</p>}
          </div>
        </div>
        {view&&view.total>0&&<div className="bar" role="progressbar" aria-label="Today's task progress" aria-valuemin={0} aria-valuemax={view.total} aria-valuenow={view.done}>
          <span style={{width:pct+"%"}}/>
        </div>}
        {upcomingError?<p className="muted text-xs" role="status">Upcoming tasks unavailable. <button type="button" className="qh-inline" onClick={retryUpcoming}>Retry upcoming</button></p>:
          <p className="muted text-xs">{upcoming===undefined?"Checking upcoming tasks…":upcoming===0?"No open tasks in the next 6 days":`${upcoming} open ${upcoming===1?"task":"tasks"} in the next 6 days`}</p>}
        {deadlineError
          ? <p className="muted text-xs" role="status">Plan cutoff unavailable. <button type="button" className="qh-inline" onClick={retryDeadline}>Retry cutoff</button></p>
          : deadline && <p className="muted text-xs">Workday plan cutoff: <strong>{deadline}</strong> Ghana time</p>}
        <div className="qh-actions"><Link className="button" href={schedule} prefetch={false}>
          <CalendarDays size={15} aria-hidden="true"/>{view?.total===0?"Plan today":"Open My Schedule"}
        </Link>{submitPlan}</div>
      </div>
      <div className="card">
        <p className="eyebrow">Daily quests</p><h3>My scheduled tasks</h3>
        {unavailable?<p role="status" className="muted text-xs">Today’s tasks could not be verified. <button type="button" className="qh-inline" onClick={retry}>Retry</button></p>:
          !view?<p role="status" className="muted text-xs">Loading tasks…</p>:view.total===0?<p className="muted text-xs">No tasks scheduled for today.</p>:
          <><ul className="quest-list" aria-label="My scheduled tasks">
            {view.tasks.map(task=><li key={task.id}><Link prefetch={false} className={`quest ${task.status==="done"?"done":""}`}
              href={`${schedule}&${new URLSearchParams({todo:task.id,date:day})}`}>
              <span className="quest-icon" aria-hidden="true">{task.status==="done"?<Check size={15}/>:<CircleHelp size={15}/>}</span>
              <span className="quest-body"><span className="quest-title">{task.title}</span></span>
              <span className="pill">{task.status==="done"?"Done":"Open"}</span>
              <ChevronRight size={15} aria-hidden="true"/>
            </Link></li>)}
          </ul>{view.total>view.tasks.length&&<Link prefetch={false} href={schedule} className="qh-inline inline-flex items-center text-xs">
            View all {view.total} in My Schedule
          </Link>}</>}
      </div>
    </div>
    {planStreak}
    {loggedCalls}
  </section>;
}
