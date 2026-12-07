"use client";

import { useId, useState } from "react";
import { ArrowUpRight, CalendarDays, ChartNoAxesColumnIncreasing, Wallet, PhoneCall, Route } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useEngagementDashboard, type EngagementDrillDownKey } from "../../../shared/hooks/useEngagementDashboard";
import { bucketByWeek, bucketByYear, filterDatesInRange, periodToRange, type PeriodFilter } from "../../../shared/lib/engagementPeriod";
import { fmtLongDate, ghs } from "../../../shared/lib/format";
import { EngagementDrillDownSheet } from "../../../shared/ui/EngagementDrillDownSheet";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import type { ActivityLogEntry, Lead, Payment, SiteVisit } from "../../../types/domain";

export type EvidenceStatus = "ready" | "loading" | "unavailable";

function CallTrend({ title, periods, status, annual=false }: {
  title:string; periods:readonly {label:string;count:number}[];status:EvidenceStatus;annual?:boolean;
}) {
  const peak = Math.max(1, ...periods.map(period => period.count));
  const fillId=useId();
  const points=periods.map((point,index)=>[periods.length===1?280:16+528*index/(periods.length-1),130-101*point.count/peak]);
  const polyline=points.map(point=>point.join(",")).join(" ");
  const area=points.length>1?`16,130 ${polyline} 544,130`:"";
  const color=annual?"#14A690":"#4c76e3";
  return <Card className="min-w-0 gap-3 shadow-none">
    <CardHeader><CardTitle className="flex items-center gap-2 text-sm font-semibold"><ChartNoAxesColumnIncreasing aria-hidden="true" size={16}/>{title}</CardTitle></CardHeader>
    <CardContent>
      {status!=="ready" ? <p role="status" className="grid h-36 place-items-center text-sm text-muted-foreground">{status==="loading"?"Loading call activity…":"Call activity unavailable"}</p> :
      !periods.some(p=>p.count>0) ? <p className="grid h-36 place-items-center text-sm text-muted-foreground">No calls logged in this period.</p> :
      <>
        <svg aria-hidden="true" viewBox="0 0 560 142" className="h-40 w-full" preserveAspectRatio="none">
          <defs><linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity=".30"/><stop offset="100%" stopColor={color} stopOpacity=".025"/>
          </linearGradient></defs>
          {[29,62,96,130].map(y=><line key={y} x1="16" x2="544" y1={y} y2={y} stroke="var(--border)" strokeDasharray="4 4"/>)}
          {area&&<polygon points={area} fill={`url(#${fillId})`}/>}
          <polyline points={polyline} fill="none" stroke={color} strokeWidth="2.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round"/>
          {points.length===1&&<circle cx={points[0][0]} cy={points[0][1]} r="4" fill={color}/>}
        </svg>
        <div aria-hidden="true" className="flex justify-between gap-2 pt-2 text-xs text-muted-foreground"><span>{periods[0]?.label}</span><span>{periods.at(-1)?.label}</span></div>
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="flex min-h-9 w-fit cursor-pointer items-center underline-offset-4 hover:underline">View exact call counts</summary>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
            {periods.map((p,i)=><div key={i} className="flex justify-between gap-2 border-b py-1"><dt>{p.label}</dt><dd className="tabular-nums">{p.count}</dd></div>)}
          </dl>
        </details>
      </>}
    </CardContent>
  </Card>;
}

export function PipelineEngagement({leadRows,activity,visits,payments,states,scope,onRetry,filter,visitsHref,cashMismatch}:{
  leadRows:Lead[];activity:ActivityLogEntry[];visits:SiteVisit[];payments:Payment[];
  states:Record<"register"|"calls"|"visits"|"cash",EvidenceStatus>;scope?:string;onRetry:()=>void;filter:PeriodFilter;visitsHref?:string;cashMismatch:boolean;
}) {
  const {metrics,drilldown,activityDates} = useEngagementDashboard(leadRows,activity,visits,payments,filter);
  const selectedRange=periodToRange(filter);
  const rangedDates=filter.granularity==='custom'?filterDatesInRange(activityDates,selectedRange):[];
  const datedSeries=filter.granularity!=='custom'?metrics.dayChart:
    Date.parse(selectedRange.to)-Date.parse(selectedRange.from)>366*864e5?bucketByYear(rangedDates):bucketByWeek(rangedDates,selectedRange);
  const [open,setOpen]=useState<EngagementDrillDownKey|null>(null);
  const range=periodToRange(filter);
  const period=range.from===range.to?fmtLongDate(range.from):`${fmtLongDate(range.from)} – ${fmtLongDate(range.to)}`;
  type Tile={key:EngagementDrillDownKey;label:string;value:string;source:keyof typeof states;icon?:typeof PhoneCall};
  const primary:Tile[]=[
    {key:"callsLogged",label:"Calls logged",value:String(metrics.callsLogged),source:"calls",icon:PhoneCall},
    {key:"siteVisitsInPeriod",label:"Confirmed site visits",value:String(metrics.siteVisitsInPeriod),source:"visits",icon:CalendarDays},
    {key:"openFollowUpsDue",label:"Follow-ups due",value:String(metrics.openFollowUpsDue),source:"calls",icon:Route},
    {key:"cashInPeriod",label:"Approved collections",value:ghs(metrics.cashInPeriod),source:"cash",icon:Wallet},
  ];
  const accents = {
    callsLogged: "border-blue-500/20 bg-blue-500/5 text-blue-700 dark:text-blue-300",
    siteVisitsInPeriod: "border-teal-500/20 bg-teal-500/5 text-teal-700 dark:text-teal-300",
    openFollowUpsDue: "border-amber-500/20 bg-amber-500/5 text-amber-800 dark:text-amber-300",
    cashInPeriod: "border-emerald-500/20 bg-emerald-500/5 text-emerald-700 dark:text-emerald-300",
  } as const;
  const secondary:Tile[]=[
    {key:"avgCallsPerActiveDay",label:"Avg. calls / active day",value:metrics.avgCallsPerActiveDay.toFixed(1),source:"calls"},
    {key:"callDaysInPeriod",label:"Active call days",value:String(metrics.callDaysInPeriod),source:"calls"},
    {key:"clientsEverVisited",label:"Clients who attended in period",value:String(metrics.clientsEverVisited),source:"visits"},
    {key:"boughtClients",label:"Bought clients",value:String(metrics.boughtClients),source:"register"},
    {key:"notYetBought",label:"Not yet bought",value:String(metrics.notYetBought),source:"register"},
    {key:"outstandingBalance",label:"Current outstanding balance",value:ghs(metrics.outstandingBalance),source:"register"},
    {key:"clientsInRegister",label:"Clients in register",value:String(metrics.clientsInRegister),source:"register"},
    {key:"activeDeals",label:"Active deals",value:String(metrics.activeDeals),source:"register"},
  ];
  const selected=[...primary,...secondary].find(item=>item.key===open);
  function state(tile:Tile){return states.register==="ready"?states[tile.source]:states.register;}
  function value(tile:Tile){return state(tile)==="ready"?tile.value:state(tile)==="loading"?"Loading…":"Unavailable";}
  const nonCashError=states.register==="unavailable"||states.calls==="unavailable"||states.visits==="unavailable";
  return <section aria-labelledby="pipeline-engagement-heading" className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-medium text-muted-foreground">{scope??"My pipeline"}</p>
        <h2 id="pipeline-engagement-heading" className="text-xl font-semibold tracking-tight">Engagement dashboard</h2>
        <p className="mt-1 text-sm text-muted-foreground">{period}</p>
      </div>
    </header>
    <Card className="min-w-0 gap-2 shadow-none">
      <CardHeader><CardTitle className="text-sm font-semibold">Pipeline engagement metrics</CardTitle></CardHeader>
      <CardContent className="grid grid-cols-2 gap-x-4 lg:grid-cols-4">
        {secondary.map(tile=><button type="button" key={tile.key} disabled={state(tile)!=="ready"} onClick={()=>setOpen(tile.key)}
          className="flex min-h-14 min-w-0 flex-col justify-center gap-1 border-b py-2 text-left focus-visible:outline-2 focus-visible:outline-ring enabled:hover:text-primary">
          <span className="break-words text-xs text-muted-foreground">{tile.label}</span>
          <strong className="break-words text-sm font-semibold tabular-nums">{value(tile)}</strong>
        </button>)}
      </CardContent>
    </Card>
    <div className="grid min-w-0 gap-3 lg:grid-cols-2">
      <CallTrend title={filter.month==="all"?"Calls across the selected year":"Calls in the selected period"} periods={datedSeries} status={states.calls}/>
      <CallTrend title={`Calls by month · ${filter.year}`} periods={metrics.monthChart} status={states.calls} annual/>
    </div>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {primary.map(tile=>tile.key==="siteVisitsInPeriod" && visitsHref && state(tile)==="ready" ? <Link key={tile.key} href={visitsHref} className="flex min-w-0 flex-col gap-3 rounded-xl border border-teal-500/25 bg-teal-500/5 p-3 text-left hover:bg-teal-500/10 sm:p-4"><span className="flex justify-between text-teal-700 dark:text-teal-300"><CalendarDays size={16} aria-hidden="true"/><ArrowUpRight size={15} aria-hidden="true"/></span><span className="text-xs font-medium text-muted-foreground">{tile.label}</span><strong className="text-xl font-semibold tabular-nums sm:text-2xl">{tile.value}</strong></Link> : <button type="button" key={tile.key} disabled={state(tile)!=="ready"} onClick={()=>setOpen(tile.key)}
        className={`group flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-3 text-left text-card-foreground transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:hover:bg-card motion-reduce:transition-none sm:p-4 ${accents[tile.key as keyof typeof accents]}`}>
        <span className="flex w-full items-center justify-between gap-1">
          {tile.icon&&<tile.icon aria-hidden="true" className="size-4 shrink-0"/>}
          {state(tile)==="ready"&&<ArrowUpRight aria-hidden="true" size={15}/>}
        </span>
        <span className="break-words text-xs font-medium text-muted-foreground">{tile.label}</span>
        <strong className={`break-words font-semibold tracking-tight tabular-nums ${state(tile)==="ready"?"text-xl sm:text-2xl":"text-sm text-muted-foreground"}`}>{value(tile)}</strong>
        {tile.key==="cashInPeriod"&&state(tile)==="unavailable"&&<small className="text-xs font-normal text-muted-foreground">{cashMismatch?"Approved payments don’t reconcile with recorded lead balances.":"Approved payments could not be loaded."}</small>}
      </button>)}
    </div>
    {nonCashError&&<p role="status" className="text-sm text-muted-foreground">Activity did not load completely. <button type="button" className="underline" onClick={onRetry}>Retry activity</button></p>}
    {selected&&state(selected)==="ready"&&
      <EngagementDrillDownSheet entry={drilldown[selected.key]} periodLabel={period} onOpenChange={visible=>{if(!visible)setOpen(null);}}/>}
  </section>;
}
