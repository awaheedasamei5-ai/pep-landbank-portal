"use client";

import { useState } from "react";
import { ArrowUpRight, CalendarDays, ChartNoAxesColumnIncreasing, Wallet, PhoneCall, Route } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useEngagementDashboard, type EngagementDrillDownKey } from "../../../shared/hooks/useEngagementDashboard";
import { periodToRange } from "../../../shared/lib/engagementPeriod";
import { fmtLongDate, ghs } from "../../../shared/lib/format";
import { EngagementDrillDownSheet } from "../../../shared/ui/EngagementDrillDownSheet";
import { EngagementPeriodFilterBar } from "../../../shared/ui/EngagementPeriodFilterBar";
import type { ActivityLogEntry, Lead, Payment, SiteVisit } from "../../../types/domain";

export type EvidenceStatus = "ready" | "loading" | "unavailable";

function CallBars({ title, periods, status, annual=false }: {
  title:string; periods:readonly {label:string;count:number}[];status:EvidenceStatus;annual?:boolean;
}) {
  const peak = Math.max(1, ...periods.map(period => period.count));
  return <Card className="min-w-0 gap-3 shadow-none">
    <CardHeader><CardTitle className="flex items-center gap-2 text-sm font-semibold"><ChartNoAxesColumnIncreasing aria-hidden="true" size={16}/>{title}</CardTitle></CardHeader>
    <CardContent>
      {status!=="ready" ? <p role="status" className="grid h-36 place-items-center text-sm text-muted-foreground">{status==="loading"?"Loading call activity…":"Call activity unavailable"}</p> :
      !periods.some(p=>p.count>0) ? <p className="grid h-36 place-items-center text-sm text-muted-foreground">No calls logged in this period.</p> :
      <>
        <div aria-hidden="true" className="flex h-32 items-end gap-1 border-b px-1 [background:repeating-linear-gradient(to_top,transparent_0,transparent_calc(25%-1px),var(--border)_25%)] sm:gap-2">
          {periods.map((p,i)=><span key={i} className="flex h-full min-w-0 flex-1 items-end" title={`${p.label}: ${p.count} calls`}>
            <span className={`w-full rounded-t-sm ${annual?"bg-teal-600 dark:bg-teal-400":"bg-blue-600 dark:bg-blue-400"}`} style={{height:`${100*p.count/peak}%`}}/>
          </span>)}
        </div>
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

export function PipelineEngagement({leadRows,activity,visits,payments,states,scope,onRetry}:{
  leadRows:Lead[];activity:ActivityLogEntry[];visits:SiteVisit[];payments:Payment[];
  states:Record<"register"|"calls"|"visits"|"cash",EvidenceStatus>;scope?:string;onRetry:()=>void;
}) {
  const {filter,setFilter,metrics,drilldown,activityDates} = useEngagementDashboard(leadRows,activity,visits,payments);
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
    {key:"clientsEverVisited",label:"Clients with a confirmed visit",value:String(metrics.clientsEverVisited),source:"visits"},
    {key:"boughtClients",label:"Bought clients",value:String(metrics.boughtClients),source:"register"},
    {key:"notYetBought",label:"Not yet bought",value:String(metrics.notYetBought),source:"register"},
    {key:"outstandingBalance",label:"Outstanding balance",value:ghs(metrics.outstandingBalance),source:"register"},
    {key:"clientsInRegister",label:"Clients in register",value:String(metrics.clientsInRegister),source:"register"},
    {key:"activeDeals",label:"Active deals",value:String(metrics.activeDeals),source:"register"},
  ];
  const selected=[...primary,...secondary].find(item=>item.key===open);
  function state(tile:Tile){return states.register==="ready"?states[tile.source]:states.register;}
  function value(tile:Tile){return state(tile)==="ready"?tile.value:state(tile)==="loading"?"Loading…":"Unavailable";}
  const incomplete=Object.values(states).includes("unavailable");
  return <section aria-labelledby="pipeline-engagement-heading" className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-medium text-muted-foreground">{scope??"My pipeline"}</p>
        <h2 id="pipeline-engagement-heading" className="text-xl font-semibold tracking-tight">Engagement dashboard</h2>
        <p className="mt-1 text-sm text-muted-foreground">{period}</p>
      </div>
      <EngagementPeriodFilterBar filter={filter} onChange={setFilter} activityDates={activityDates} showGranularityTabs={false}/>
    </header>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {primary.map(tile=><button type="button" key={tile.key} disabled={state(tile)!=="ready"} onClick={()=>setOpen(tile.key)}
        className={`group flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-3 text-left text-card-foreground transition-colors hover:bg-muted/60 focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default disabled:hover:bg-card motion-reduce:transition-none sm:p-4 ${accents[tile.key as keyof typeof accents]}`}>
        <span className="flex w-full items-center justify-between gap-1">
          {tile.icon&&<tile.icon aria-hidden="true" className="size-4 shrink-0"/>}
          {state(tile)==="ready"&&<ArrowUpRight aria-hidden="true" size={15}/>}
        </span>
        <span className="break-words text-xs font-medium text-muted-foreground">{tile.label}</span>
        <strong className={`break-words font-semibold tracking-tight tabular-nums ${state(tile)==="ready"?"text-xl sm:text-2xl":"text-sm text-muted-foreground"}`}>{value(tile)}</strong>
      </button>)}
    </div>
    {incomplete&&<p role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      Some figures could not be verified. <button type="button" onClick={onRetry} className="min-h-9 font-medium text-foreground underline-offset-4 hover:underline">Retry</button>
    </p>}
    <div className="grid min-w-0 gap-3 lg:grid-cols-2">
      <CallBars title={filter.month==="all"?"Calls across the selected year":"Calls in the selected period"} periods={metrics.dayChart} status={states.calls}/>
      <CallBars title="Calls by month" periods={metrics.monthChart} status={states.calls} annual/>
    </div>
    <Card className="min-w-0 gap-2 shadow-none">
      <CardHeader><CardTitle className="text-sm font-semibold">More engagement metrics</CardTitle></CardHeader>
      <CardContent className="grid grid-cols-2 gap-x-4 lg:grid-cols-4">
        {secondary.map(tile=><button type="button" key={tile.key} disabled={state(tile)!=="ready"} onClick={()=>setOpen(tile.key)}
          className="flex min-h-14 min-w-0 flex-col justify-center gap-1 border-b py-2 text-left focus-visible:outline-2 focus-visible:outline-ring enabled:hover:text-primary">
          <span className="break-words text-xs text-muted-foreground">{tile.label}</span>
          <strong className="break-words text-sm font-semibold tabular-nums">{value(tile)}</strong>
        </button>)}
      </CardContent>
    </Card>
    {selected&&state(selected)==="ready"&&
      <EngagementDrillDownSheet entry={drilldown[selected.key]} periodLabel={period} onOpenChange={visible=>{if(!visible)setOpen(null);}}/>}
  </section>;
}
