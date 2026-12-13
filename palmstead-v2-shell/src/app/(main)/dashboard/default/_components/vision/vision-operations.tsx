"use client";

import { ClipboardCheck, CalendarClock } from "lucide-react";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { requireSupabase } from "@/lib/supabase.client";
import { useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { useMissionsDay } from "../home-missions-operations";
import styles from "./vision-home-layout.module.css";

export function VisionOperations({staffKey,active,manager,name,missions}:{staffKey:string;active:boolean;manager:boolean;name:string;missions?:ReactNode}) {
  const day=useMissionsDay();
  const access=useNavigationAccess(staffKey,manager&&active);
  const allowed=active&&!!staffKey&&(manager||(access.isSuccess&&!access.isPaused&&access.data?.["operations.todos.view"]===true));
  const tasks=useQuery({queryKey:["myTodos","vision-home",staffKey,manager,day],enabled:allowed,retry:false,
    queryFn:async({signal})=>{
      const q=requireSupabase().from("op_todos").select("id,title,status,assigned_to,assigned_to_name,start_time,end_time",{count:"exact"})
        .eq("item_date",day).in("status",["open","done"]).order("start_time",{nullsFirst:false}).order("id").limit(10);
      if(!manager)q.eq("assigned_to",staffKey);
      const {data,count,error}=await q.abortSignal(signal);
      if(error||count==null||!data||count<data.length||(!manager&&data.some(r=>r.assigned_to!==staffKey)))throw new Error("Tasks could not be verified.");
      return {rows:data,count};
    }});
  const result=allowed&&tasks.isSuccess&&!tasks.isPaused?tasks.data:undefined;
  return <section className={styles.surface} aria-labelledby="vision-ops"><h2 id="vision-ops">Operations Tracker{missions?" & Today’s Missions":""}</h2>
    <p className={styles.subtle}>Today’s tasks · Ghana time</p>
    {!result?<p role="status">{allowed?(tasks.isLoading?"Loading tasks…":"Task list unavailable"):"No task access"}</p>:result.rows.length===0?<p>No tasks scheduled today.</p>:
      <><div className={styles.taskScroll}><table className={styles.tasks}>
        <thead><tr><th scope="col">Task</th><th scope="col">Assigned to</th><th scope="col">Start–end</th><th scope="col">Completion</th></tr></thead>
        <tbody>{result.rows.map(row=>{const done=row.status==="done";return <tr key={row.id}>
          <th scope="row"><span className={styles.taskIdentity}>{done?<ClipboardCheck size={15} aria-hidden="true"/>:<CalendarClock size={15} aria-hidden="true"/>}{!manager?<Link href={`/dashboard/operations?view=schedule&todo=${encodeURIComponent(row.id)}&date=${day}`}>{row.title}</Link>:row.title}</span></th><td>{row.assigned_to_name||(row.assigned_to===staffKey?name:"Name unavailable")}</td>
          <td>{row.start_time?.slice(0,5)??"—"} – {row.end_time?.slice(0,5)??"—"}</td>
          <td>{done?<><span>100%</span><progress aria-label={row.title+" completion"} max={100} value={100}/></>:<span className={styles.subtle}>Progress not reported</span>}</td>
        </tr>;})}</tbody>
      </table></div>{result.count>result.rows.length&&<small>Showing {result.rows.length} of {result.count} tasks.</small>}</>}
    {allowed&&<Link href="/dashboard/operations?view=schedule" className={styles.welcomeLink}>Open My Schedule</Link>}
    {missions&&<div className={styles.missionShelf}>{missions}</div>}
  </section>;
}
