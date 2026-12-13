"use client";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ArrowUpRight } from "lucide-react";
import type { CSSProperties } from "react";
import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { ONLINE_WINDOW_MS } from "@/lib/palmstead/use-presence-heartbeat";
import styles from "./vision-home-layout.module.css";

function staffDisplayName(name: unknown) {
  const full = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  if (!full) return { full: "Staff member", first: "Staff member", initials: "?" };
  const parts = full.split(" ");
  const initials = [parts[0], ...(parts.length > 1 ? [parts[parts.length - 1]] : [])]
    .map((part) => Array.from(part)[0]).join("").toLocaleUpperCase("en-GH");
  return { full, first: parts[0], initials };
}

export function VisionPresence({viewerKey}:{viewerKey:string}) {
  const query=useQuery({queryKey:["vision-home-presence",viewerKey],enabled:!!viewerKey,refetchInterval:30_000,retry:false,
    queryFn:async({signal})=>{
      const {data,error,count}=await requireSupabase().from("profiles")
        .select("agent_key,name,last_seen_at",{count:"exact"}).eq("active",true).order("name").abortSignal(signal);
      if(error||!data||data.length!==count)throw new Error("Team presence could not be verified.");
      const now=Date.now();
      return data.map(r=>{
        const last=typeof r.last_seen_at==="string"?Date.parse(r.last_seen_at):NaN;
        const ago=Number.isFinite(last)&&last<=now?now-last:null;
        return {id:r.agent_key,name:staffDisplayName(r.name),last:ago===null?null:last,online:ago!==null&&ago<=ONLINE_WINDOW_MS,
          recency:ago===null?0:Math.max(9,100-Math.log1p(ago/60000)*11)};
      });
    }});
  const roster=query.isSuccess&&!query.isPaused?query.data:undefined;
  const online=roster?.filter(r=>r.online).length;
  const format=new Intl.DateTimeFormat("en-GH",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hourCycle:"h23",timeZone:"Africa/Accra"});
  const colors=["#38bdf8","#8b73f0","#0aaf84","#e4a437","#e56e98","#347af7"];
  return <section className={styles.surface}>
    {roster&&roster.length>0&&<div className={styles.activityInset} aria-label="Staff activity strips">
      {roster.map((r,i)=><div key={r.id} className={styles.activityColumn} tabIndex={0} data-recent={r.online||undefined} style={{"--strip":colors[i%colors.length],"--delay":`${(i%6)*-.32}s`} as CSSProperties}><span aria-hidden="true" className={styles.activityBar} style={{"--recency":`${r.recency}%`} as CSSProperties}/><small aria-hidden="true">{r.name.first}</small><span className={styles.activityDetail}>{r.name.full} · {r.last===null?"No activity recorded":`Last seen ${format.format(new Date(r.last))} GMT`}</span></div>)}
    </div>}
    <header className={styles.panelHeading}><h2>Active Users</h2><Link href="/dashboard/directory" className={styles.panelAction} aria-label="Open Staff Directory"><ArrowUpRight size={18} aria-hidden="true"/></Link></header><p className={styles.subtle}>Last activity · bar height shows recency, not login frequency</p>
    {!roster?<p role="status">{query.isLoading?"Checking team presence…":"Team presence unavailable"}</p>:<>
      <p className={styles.metricValue}>{online} / {roster.length} active now</p>
      {!!roster.length&&<meter min={0} max={roster.length} value={online} aria-label="Recently active team members" className={styles.presenceMeter}/>}
      <ul className={styles.roster}>{roster.map(r=><li key={r.id}><span className="flex min-w-0 items-center gap-1.5" title={r.name.full}>
        <span aria-hidden="true" className="grid size-6 shrink-0 select-none place-items-center rounded-full bg-primary/10 text-[.63rem] font-semibold text-primary">{r.name.initials}</span>
        <span aria-hidden="true" className="truncate font-medium">{r.name.first}</span>
        <span className="sr-only">{r.name.full}</span>
      </span><small>{r.last===null?"No activity recorded":<time dateTime={new Date(r.last).toISOString()}>Last seen {format.format(new Date(r.last))} GMT</time>}</small></li>)}</ul>
    </>}
  </section>;
}
