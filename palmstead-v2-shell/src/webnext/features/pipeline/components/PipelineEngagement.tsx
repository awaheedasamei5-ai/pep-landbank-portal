"use client";

import { useState } from "react";
import { ArrowUpRight, CalendarDays, Wallet, PhoneCall, Route } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useEngagementDashboard, type EngagementDrillDownKey } from "../../../shared/hooks/useEngagementDashboard";
import { bucketByWeek, bucketByYear, filterDatesInRange, periodToRange, type PeriodFilter } from "../../../shared/lib/engagementPeriod";
import { fmtLongDate, ghs } from "../../../shared/lib/format";
import { EngagementDrillDownSheet } from "../../../shared/ui/EngagementDrillDownSheet";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import type { ActivityLogEntry, Lead, Payment, SiteVisit } from "../../../types/domain";

import { PipelineCallTrend } from "./PipelineCallTrend";

export type EvidenceStatus = "ready" | "loading" | "unavailable";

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
      <PipelineCallTrend title="Calls in the selected period" period={period} periods={datedSeries} status={states.calls}/>
      <PipelineCallTrend title={`Calls by month · ${filter.year}`} periods={metrics.monthChart} status={states.calls} annual/>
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
