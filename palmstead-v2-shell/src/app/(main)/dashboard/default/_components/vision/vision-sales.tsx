"use client";

import { useEffect,useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { requireSupabase } from "@/lib/supabase.client";
import { DeferredRevenueChart } from "../orbyn/deferred-charts";
import { selectVisionPaymentDays, selectVisionPaymentTrend, visionPaymentReadOptions } from "./vision-payment-read-model";
import { monthHomeDateScope, type HomeDateScope } from "./reference-period";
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

export function VisionSales({staffKey,manager,reporting,motionPaused,today}:{staffKey:string;manager:boolean;reporting:HomeDateScope|null;motionPaused:boolean;today:string}) {
  const fallback=salesWindows(today);
  const current=reporting??fallback.current;
  const selectedYear=Number(current.from.slice(0,4))-1;
  const compareMonth=reporting?monthHomeDateScope(`${selectedYear}-${current.from.slice(5,7)}`,today):null;
  const previous=compareMonth?{from:compareMonth.from,to:compareMonth.to.slice(0,8)+String(Math.min(Number(compareMonth.to.slice(8)),Number(current.to.slice(8)))).padStart(2,"0")}:fallback.previous;
  const dateLabel=(d:string)=>month.format(new Date(d+"T00:00:00Z"))+" "+d.slice(0,4);
  const [motion,setMotion]=useState(false);
  useEffect(()=>{
    const m=window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync=()=>setMotion(!m.matches);
    sync();
    m.addEventListener("change",sync);
    return ()=>m.removeEventListener("change",sync);
  },[]);
  const viewer={active:!!staffKey,role:manager?"manager" as const:"agent" as const,staffKey};
  const select=reporting?selectVisionPaymentDays:selectVisionPaymentTrend;
  const trend=useQuery({...visionPaymentReadOptions(viewer,current,requireSupabase),select});
  const compare=useQuery({...visionPaymentReadOptions(viewer,previous,requireSupabase),select});
  const comparable=compare.isSuccess&&!compare.isPaused?compare.data:undefined;
  const points=trend.isSuccess&&!trend.isPaused?trend.data.map((entry,index)=>({
    period:reporting?entry.key.slice(8,10):month.format(new Date(entry.key+"-01T00:00:00Z")),revenue:entry.amount,prior:comparable?.[index]?.amount,
  })):undefined;
  return <section className={styles.surface} aria-labelledby="vision-sales-title">
    <header className={styles.panelHeading}><h2 id="vision-sales-title">Sales Overview</h2>
      <Link className={styles.panelAction} href={manager?"/dashboard/finance":"/dashboard/pipeline?view=dashboard"} aria-label={manager?"Open Finance":"Open pipeline summary"}><ArrowUpRight size={18} aria-hidden="true"/></Link></header>
    <p className={styles.subtle}>Approved payments · {reporting?`${dateLabel(current.from)} vs ${dateLabel(previous.from)}`:"Latest 12 months vs the same months a year earlier"}</p>
    {points?<><div className={styles.salesLegend}><span>{reporting?dateLabel(current.from):"Latest 12 months"}</span>{comparable?<span>{reporting?dateLabel(previous.from):"Same months last year"}</span>:<span role="status">{compare.isError||compare.isPaused?"Prior period unavailable":"Loading prior period…"}</span>}</div>
      <DeferredRevenueChart points={points} showPrior={!!comparable} vision animate={motion&&!motionPaused}/>
    </>:<p role="status">{trend.isLoading?"Loading monthly sales…":"Monthly sales unavailable"}</p>}
  </section>;
}
