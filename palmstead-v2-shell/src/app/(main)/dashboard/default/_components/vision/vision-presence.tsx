"use client";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ArrowUpRight } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { ONLINE_WINDOW_MS } from "@/lib/palmstead/use-presence-heartbeat";
import styles from "./vision-home-layout.module.css";

export function VisionPresence({viewerKey}:{viewerKey:string}) {
  const query=useQuery({queryKey:["vision-home-presence",viewerKey],enabled:!!viewerKey,refetchInterval:30_000,retry:false,
    queryFn:async({signal})=>{
      const {data,error,count}=await requireSupabase().from("profiles")
        .select("agent_key,name,last_seen_at",{count:"exact"}).eq("active",true).order("name").abortSignal(signal);
      if(error||!data||data.length!==count)throw new Error("Team presence could not be verified.");
      const cutoff=Date.now()-ONLINE_WINDOW_MS;
      return data.map(r=>({id:r.agent_key,name:r.name,online:!!r.last_seen_at&&Date.parse(r.last_seen_at)>=cutoff}));
    }});
  const roster=query.isSuccess&&!query.isPaused?query.data:undefined;
  const online=roster?.filter(r=>r.online).length;
  return <section className={styles.surface}>
    {roster&&roster.length>0&&<div className={styles.activityInset} aria-hidden="true">
      {[["Recently active",online??0],["Other team members",roster.length-(online??0)]].map(([label,value])=><div key={label} className={styles.activityColumn}>
        <strong>{value}</strong><span className={styles.activityBar} style={{height:`${100*Number(value)/roster.length}%`}}/><small>{label}</small>
      </div>)}
    </div>}
    <header className={styles.panelHeading}><h2>Active Users</h2><Link href="/dashboard/directory" className={styles.panelAction} aria-label="Open Staff Directory"><ArrowUpRight size={18} aria-hidden="true"/></Link></header><p className={styles.subtle}>Seen in the last 5 minutes · not a productivity score</p>
    {!roster?<p role="status">{query.isLoading?"Checking team presence…":"Team presence unavailable"}</p>:<>
      <p className={styles.metricValue}>{online} / {roster.length} active now</p>
      {!!roster.length&&<meter min={0} max={roster.length} value={online} aria-label="Recently active team members" className={styles.presenceMeter}/>}
      <ul className={styles.roster}>{roster.map(r=><li key={r.id}><span>{r.name}</span><small>{r.online?"Recently active":"Not recently seen"}</small></li>)}</ul>
    </>}
  </section>;
}
