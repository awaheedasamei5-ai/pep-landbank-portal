"use client";

import { useEffect,useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { requireSupabase } from "@/lib/supabase.client";
import { DeferredRevenueChart } from "../orbyn/deferred-charts";
import { homeGhanaDay, sumHomeDateScope } from "./reference-period";
import styles from "./vision-home-layout.module.css";

const month=new Intl.DateTimeFormat("en-GH",{month:"short",timeZone:"Africa/Accra"});
const formatDay=(date:Date)=>date.toISOString().slice(0,10);

function salesWindows(to:string) {
  const edge=new Date(to+"T00:00:00Z");
  const year=edge.getUTCFullYear(), m=edge.getUTCMonth(), day=edge.getUTCDate();
  const previousEnd=new Date(Date.UTC(year-1,m,Math.min(day,new Date(Date.UTC(year-1,m+1,0)).getUTCDate())));
  return {current:{from:formatDay(new Date(Date.UTC(year,m-11,1))),to},
    previous:{from:formatDay(new Date(Date.UTC(year-1,m-11,1))),to:formatDay(previousEnd)}};
}

export function VisionSales({staffKey,manager}:{staffKey:string;manager:boolean}) {
  const to=homeGhanaDay();
  const {current,previous}=salesWindows(to);
  const [motion,setMotion]=useState(false);
  useEffect(()=>{
    const m=window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync=()=>setMotion(!m.matches);
    sync();
    m.addEventListener("change",sync);
    return ()=>m.removeEventListener("change",sync);
  },[]);
  const read=async({from,to}:typeof current,signal:AbortSignal)=>{
    const q=requireSupabase().from("payments").select("payment_date,amount",{count:"exact"})
      .eq("status","approved").is("voided_at",null).gte("payment_date",from).lte("payment_date",to);
    if(!manager)q.eq("agent_key",staffKey);
    const {data,count,error}=await q.abortSignal(signal);
    if(error||!Array.isArray(data)||data.length!==count)throw new Error("Monthly sales could not be verified.");
    return sumHomeDateScope({from,to},data).trend;
  };
  const base=["vision-home-sales",staffKey,manager] as const;
  const trend=useQuery({queryKey:[...base,current.from,current.to],enabled:!!staffKey,retry:false,queryFn:({signal})=>read(current,signal)});
  const compare=useQuery({queryKey:[...base,previous.from,previous.to],enabled:!!staffKey,retry:false,queryFn:({signal})=>read(previous,signal)});
  const comparable=compare.isSuccess&&!compare.isPaused?compare.data:undefined;
  const points=trend.isSuccess&&!trend.isPaused?trend.data.map((entry,index)=>({
    period:month.format(new Date(entry.key+"-01T00:00:00Z")),revenue:entry.amount,prior:comparable?.[index]?.amount,
  })):undefined;
  return <section className={styles.surface} aria-labelledby="vision-sales-title">
    <header className={styles.panelHeading}><h2 id="vision-sales-title">Sales Overview</h2>
      <Link className={styles.panelAction} href={manager?"/dashboard/finance":"/dashboard/pipeline?view=dashboard"} aria-label={manager?"Open Finance":"Open pipeline summary"}><ArrowUpRight size={18} aria-hidden="true"/></Link></header>
    <p className={styles.subtle}>Approved payments · Latest 12 months vs the same months a year earlier</p>
    {points?<><div className={styles.salesLegend}><span>Latest 12 months</span>{comparable?<span>Same months last year</span>:<span role="status">{compare.isError||compare.isPaused?"Prior period unavailable":"Loading prior period…"}</span>}</div>
      <DeferredRevenueChart points={points} showPrior={!!comparable} vision animate={motion}/>
    </>:<p role="status">{trend.isLoading?"Loading monthly sales…":"Monthly sales unavailable"}</p>}
  </section>;
}
