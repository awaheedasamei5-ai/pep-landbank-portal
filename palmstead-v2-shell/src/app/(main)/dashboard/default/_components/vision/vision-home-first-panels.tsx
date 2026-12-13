"use client";

// Vision UI Dashboard Free React: MiniStatisticsCard, WelcomeMark, SatisfactionRate.
// Copyright Creative Tim and Simmmple; MIT, upstream 78762699ec3de2882dda9ee9ea3bec164fc94f88.
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Banknote, CircleDollarSign, Frown, Hourglass, Meh, Smile, Users, type LucideIcon } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { useOverviewLeads } from "@/lib/palmstead/use-manager-overview";
import { requireSupabase } from "@/lib/supabase.client";
import { homeMetricHref } from "@/lib/palmstead/home-drilldown";
import { bands, categories, displayMonth, parseMeter, staffSatisfactionEnabled } from "@/webnext/features/sve-management/lib/meterSummary";
import { readVisionLeadPeriod, readVisionReceived, visionCountChange, visionMonthWindows } from "./first-row-data";
import { previousHomeDateScope,type HomeDateScope } from "./reference-period";
import styles from "./vision-home-layout.module.css";

type Viewer = { active: boolean; role: "agent"|"manager"; staffKey: string };
const amount = new Intl.NumberFormat("en-GH",{ minimumFractionDigits:2, maximumFractionDigits:2 });
const cash = (value:number) => `GH₵ ${amount.format(value)}`;
const fraction = new Intl.NumberFormat("en-GH",{style:"percent",signDisplay:"exceptZero",maximumFractionDigits:1});
const whole = new Intl.NumberFormat("en-GH");

function Stat({ label,value,hint,icon:Icon,href,trend }: {label:string;value:string;hint:string;icon:LucideIcon;href?:string;trend?:number}) {
  const contents=<><div><p className={styles.subtle}>{label}</p><p className={styles.metricValue}>{value}</p><p className={styles.kpiHint} data-direction={trend===undefined?"none":trend<0?"down":trend>0?"up":"none"}>{hint}</p></div><span className={styles.iconTile}><Icon size={21} aria-hidden="true"/></span></>;
  return href?<Link href={href} className={`${styles.surface} ${styles.stat} ${styles.statLink}`}>{contents}</Link>:<div className={`${styles.surface} ${styles.stat}`}>{contents}</div>;
}

export function useVisionMetrics(viewer:Viewer, reporting:HomeDateScope|null, today:string) {
  const summary=useOverviewLeads();
  const fallback=visionMonthWindows(new Date(today+"T00:00:00Z"));
  const current=reporting??fallback.current;
  const previous=reporting?(previousHomeDateScope(reporting,today)??fallback.previous):fallback.previous;
  const ready=viewer.active&&!!viewer.staffKey;
  const periodCount=(period:HomeDateScope)=>({queryKey:["vision-home-leads-count",viewer.role,viewer.staffKey,period.from,period.to] as const,
    enabled:ready,retry:false,queryFn:({signal}:{signal:AbortSignal})=>readVisionLeadPeriod(requireSupabase(),viewer,period,signal)});
  const created=useQuery(periodCount(current));
  const priorCreated=useQuery(periodCount(previous));
  const received=useQuery({queryKey:["vision-home-payments-received",viewer.role,viewer.staffKey,current.from,current.to],enabled:ready,
    queryFn:({signal})=>readVisionReceived(requireSupabase(),viewer,current,signal)});
  const rollup=ready&&!summary.isError&&!summary.isPaused?summary.data:undefined;
  const count=created.isSuccess&&!created.isPaused?created.data:undefined;
  const priorCount=priorCreated.isSuccess&&!priorCreated.isPaused?priorCreated.data:undefined;
  const delta=count!==undefined&&priorCount!==undefined?visionCountChange(count,priorCount):undefined;
  const change=delta?.percent;
  const priorLabel=new Intl.DateTimeFormat("en-GH",{month:"short",year:"numeric",timeZone:"Africa/Accra"}).format(new Date(previous.from+"T00:00:00Z"));
  const leadHint=change!=null?`${fraction.format(change/100)} vs ${priorLabel}`:count===undefined?(created.isError||created.isPaused?"Period count unavailable":"Counting records…"):priorCount===0?"No prior-month baseline":"Prior period unavailable";
  return [
    <Stat label={reporting?"Leads added":viewer.role==="manager"?"Total leads":"My Leads"} value={reporting?(count===undefined?"—":whole.format(count)):(rollup?whole.format(rollup.totalLeads):"—")} hint={reporting?leadHint:change!=null?`${fraction.format(change/100)} records created vs last month`:"Current pipeline"} trend={change??undefined} icon={Users} href={homeMetricHref("leads")}/>,
    <Stat label="Fully Paid" value={rollup?whole.format(rollup.fullyPaidCount):"—"} hint="Current · Clients paid in full" icon={Banknote} href={homeMetricHref("fully-paid")}/>,
    <Stat label="Outstanding" value={rollup?cash(rollup.outstanding):"—"} hint="Current · Unpaid balances" icon={Hourglass} href={homeMetricHref("outstanding")}/>,
    <Stat label="Payments Received" value={received.isSuccess&&!received.isPaused?cash(received.data):"—"} hint={received.isError||received.isPaused?"Amount unavailable":(reporting?`${current.from.slice(0,7)} · Approved payments`:"This month · Approved payments")} icon={CircleDollarSign} href={viewer.role==="manager"?"/dashboard/finance":"/dashboard/pipeline?view=dashboard"}/>,
  ] as const;
}

export function VisionWelcome({name}:{name:string}) {
  return <article className={`${styles.surface} ${styles.welcomeArt}`}>
    <div className={styles.welcomeCopy}><p className={styles.welcomeLabel}>Welcome back,</p><h2>{name}</h2><p className={styles.welcomeLabel}>Glad to see you again!</p></div>
    <Link className={styles.welcomeLink} href="/dashboard/operations?view=schedule">Open My Schedule <ArrowRight size={17} aria-hidden="true"/></Link>
  </article>;
}

export function VisionSatisfaction({viewer}:{viewer:Viewer}) {
  const personal=viewer.active&&viewer.role==="agent"&&!!viewer.staffKey&&staffSatisfactionEnabled;
  const meter=useQuery({queryKey:["staff-satisfaction-meter",viewer.staffKey],enabled:personal,staleTime:60_000,retry:false,
    queryFn:async({signal})=> {
      const {data,error}=await requireSupabase().rpc("read_sve_personal_meter").abortSignal(signal);
      if(error)throw error;
      return parseMeter(data);
    }});
  const view=personal&&meter.isSuccess&&!meter.isPaused?meter.data:undefined;
  const published=view?.status==="published"?view:undefined;
  const label=published?categories[published.category]:view?.status==="withheld"?"Not enough verified feedback":
    viewer.role==="manager"?"No company score shown":!personal||view?.status==="off"?"Reporting unavailable":
    meter.isError||meter.isPaused?"Feedback unavailable":meter.isLoading?"Checking feedback…":"Neutral";
  const faceLabel=published?categories[published.category]:"Neutral";
  const Face=published?(published.category==="needs_attention"?Frown:published.category==="mixed"?Meh:Smile):Meh;
  // The published RPC provides only a band, so do not convert it to a fake percentage.
  return <article className={`${styles.surface} ${styles.satisfactionCard}`} aria-labelledby="vision-satisfaction-title">
    <h2 id="vision-satisfaction-title">Customer Satisfaction</h2><p className={styles.subtle}>Verified customer feedback</p>
    <div className={styles.gaugeGroup}><div className={styles.gauge} aria-hidden="true"><svg viewBox="0 0 170 170"><circle cx="85" cy="85" r="72" pathLength="100" strokeDasharray="68 100"/></svg><span className={styles.gaugeGlyph} data-face={Face===Meh?"neutral":Face===Frown?"concern":"positive"}><Face size={42}/></span></div>
    <div className={styles.gaugeReadout}><span aria-hidden="true">0%</span><div role="status"><strong>{published?faceLabel:label}</strong>{!published&&label==="Neutral"&&<small>Waiting for verified feedback</small>}{published&&<small>{bands[published.responseBand]} verified · {displayMonth(published.month)}</small>}</div><span aria-hidden="true">100%</span></div></div>
  </article>;
}
