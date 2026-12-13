"use client";

// Layout and components adapted from OrbynAdmin Overview, MIT (see LICENSE).
// Working Palmstead roles, read-only hooks and drill-downs remain authoritative.
import { Search, TrendingUp, TrendingDown } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { ThemeSwitcher } from "@/app/(main)/dashboard/_components/header/theme-switcher";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useOverviewComplaints, useOverviewLeads, useOverviewPipeline } from "@/lib/palmstead/use-manager-overview";
import { homeMetricHref, pipelineGroupHref } from "@/lib/palmstead/home-drilldown";
import { homeCedi } from "../home-currency";
import { ReferencePeriodPicker } from "../reference-period-picker";
import { useReferenceCollections } from "../use-reference-collections";
import { describeHomeCollectionChange } from "../reference-period";
import { canOverlayCollections } from "./collection-comparison";
import { WorkspaceHome } from "../workspace-home";
import { HomeMissionsOperations, useHomeMissionsViewer, useMissionsDay } from "../home-missions-operations";
import { StaffSatisfaction } from "./staff-satisfaction";
import { staffSatisfactionEnabled } from "@/webnext/features/sve-management/lib/meterSummary";
import { PersonalCallMission } from "../questhabit/personal-call-mission";
import { isWorkspaceEnabled } from "@/webnext/shared/lib/scopedEngagementRead";
import { HomeCompanyNews } from "../home-company-news";
import { BannerOverview } from "../banner-overview";
import { PageHeader } from "./page-header";
import { StatCard, type HomeStat } from "./stat-card";
import { DeferredPipelineChart, DeferredRevenueChart } from "./deferred-charts";
import styles from "./orbyn.module.css";

const number = new Intl.NumberFormat("en-GH");
const percentFormat = new Intl.NumberFormat("en-GH",{style:"percent",maximumFractionDigits:1,signDisplay:"exceptZero"});
const shortNumber = new Intl.NumberFormat("en-GH",{notation:"compact",maximumFractionDigits:1});
const dayFormat = new Intl.DateTimeFormat("en-GH",{month:"short",day:"numeric",timeZone:"Africa/Accra"});
const monthFormat = new Intl.DateTimeFormat("en-GH",{month:"short",timeZone:"Africa/Accra"});
const rangeFormat = new Intl.DateTimeFormat("en-GH",{day:"numeric",month:"short",year:"numeric",timeZone:"Africa/Accra"});
const stages: Record<string,string> = {"1":"New","2A":"Site visit stage","2B":"Reserved","3":"Documents","4":"Closed",Lost:"Lost"};
const chartColors = [1,2,3,4,5,6,7,8].map(i=>`var(--chart-${i})`);
function date(value:string) {return new Date(value+"T00:00:00Z");}
function label(value:string) {
  if(value.length===4) return value;
  if(value.length===7) return monthFormat.format(date(value+"-01"));
  return dayFormat.format(date(value));
}
function display(value:unknown, isFetching:boolean,isError:boolean) {
  if(isError) return "Unavailable";
  if(isFetching&&value==null) return "Loading…";
  return value??"—";
}

function OverviewStats({ manager }: {manager:boolean}) {
  const leads=useOverviewLeads();
  const complaints=useOverviewComplaints();
  const source=leads.data;
  const leadError=leads.isError||leads.isPaused;
  const complaintError=complaints.isError||complaints.isPaused;
  const stats:HomeStat[]=[
    {label:manager?"Total leads":"My leads",value:String(display(source?number.format(source.totalLeads):undefined,leads.isLoading,leadError)),hint:"Current pipeline",href:homeMetricHref("leads")},
    {label:manager?"Fully paid clients":"My fully paid clients",value:String(display(source?number.format(source.fullyPaidCount):undefined,leads.isLoading,leadError)),hint:"Paid in full",href:homeMetricHref("fully-paid")},
    {label:manager?"Outstanding balance":"My outstanding balance",value:String(display(source?homeCedi(source.outstanding):undefined,leads.isLoading,leadError)),hint:"Unpaid client balances",href:homeMetricHref("outstanding")},
    {label:manager?"Open complaints":"My open complaints",value:String(display(complaints.data===undefined?undefined:number.format(complaints.data),complaints.isLoading,complaintError)),hint:"Awaiting resolution",href:homeMetricHref("complaints")},
  ];
  return <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">{stats.map(stat=><StatCard key={stat.href} stat={stat}/>)}</div>;
}

function RevenuePanel() {
  const q=useReferenceCollections();
  const available=q.isSuccess&&!q.isPaused?q.data:undefined;
  const prior=q.comparison.isSuccess&&!q.comparison.isPaused?q.comparison.data:undefined;
  const change=available&&prior?describeHomeCollectionChange(available.total,prior.total):null;
  const showPrior=!!available&&!!prior&&!!q.comparePeriod&&canOverlayCollections(q,q.comparePeriod,available.trend,prior.trend);
  const changeLabel=change?.direction==="unchanged"?"No change":!change?null:change.percent==null
    ? `${homeCedi(Math.abs(change.amount))} ${change.direction==="up"?"higher":"lower"}`
    : percentFormat.format(change.percent/100);
  const points=(available?.trend??[]).map((point,i)=>({period:label(point.key),revenue:point.amount,prior:showPrior?prior?.trend[i]?.amount:undefined}));
  return <Card className="min-w-0 lg:col-span-2">
    <CardHeader>
      <CardTitle>Collections</CardTitle>
      <CardDescription>Approved payments · {rangeFormat.formatRange(date(q.from),date(q.to))}</CardDescription>
    </CardHeader>
    <CardContent>
      {available?<><div className="flex flex-wrap items-center gap-2 pb-2">
        <p className="text-xl font-semibold tabular-nums">{homeCedi(available.total)}</p>
        {change&&changeLabel&&<span className={styles.delta} data-trend={change.direction}>
          {change.direction==="up"?<TrendingUp size={14} aria-hidden="true"/>:
            change.direction==="down"?<TrendingDown size={14} aria-hidden="true"/>:null}
          {changeLabel}
        </span>}
      </div>
        <DeferredRevenueChart points={points} showPrior={showPrior} />
        {q.comparePeriod&&(change?<p className="pt-2 text-xs text-muted-foreground">{showPrior?"Previous period (green):":"Compared with:"} {rangeFormat.formatRange(date(q.comparePeriod.from),date(q.comparePeriod.to))}</p>
          :q.comparison.isError||q.comparison.isPaused?<p className="pt-2 text-xs text-muted-foreground">Previous period unavailable.</p>:null)}
        <details className="mt-2 text-sm"><summary className="min-h-10 cursor-pointer content-center">Collection amounts</summary>
          <dl>{(available.trend).map(b=><div key={b.key} className="flex justify-between border-t py-1.5"><dt>{label(b.key)}</dt><dd>{homeCedi(b.amount)}</dd></div>)}</dl>
        </details>
      </>:<div className="grid min-h-60 content-center gap-2 text-sm text-muted-foreground" role="status">{q.isLoading?"Loading approved payments…":"Collections unavailable for this range."}
        {q.isError&&<button className="justify-self-start underline" onClick={()=>void q.refetch()}>Retry</button>}
      </div>}
    </CardContent>
  </Card>;
}

function PipelinePanel({manager}:{manager:boolean}) {
  const q=useOverviewPipeline(manager);
  const items=manager?q.byAgent.map(a=>({id:a.key,name:a.key==="company"?"Company Leads":a.name,value:a.value})):
    (q.data?.stageFunnel??[]).map(s=>({id:s.stage,name:stages[s.stage]??s.stage,value:s.count}));
  const active=items.filter(item=>item.value>0).map((item,i)=>({...item,fill:chartColors[i%chartColors.length]}));
  const value=manager?shortNumber.format(q.data?.pipelineValue??0):number.format(q.data?.totalLeads??0);
  const center=manager?`GH₵ ${value}`:value;
  const ready=q.isReady&&!q.isError;
  return <Card className="min-w-0">
    <CardHeader>
      <CardTitle>Pipeline at a glance</CardTitle>
      <CardDescription>{manager?"Value by agent":"My leads by stage"}</CardDescription>
    </CardHeader>
    <CardContent>
      {ready&&active.length>0?<DeferredPipelineChart items={active} center={center} caption={manager?"Pipeline value":"Leads"}/>:
        <p className="grid min-h-40 place-items-center text-sm text-muted-foreground" role="status">{q.isLoading?"Loading pipeline…":ready?"No pipeline data yet.":"Pipeline unavailable."}</p>}
    </CardContent>
    {ready&&active.length>0&&<CardFooter className="flex-col items-stretch gap-2">
      {active.map(a=><Link key={a.id} href={pipelineGroupHref(manager?"team":"stages",a.id)} className="flex min-w-0 items-center gap-2 rounded-sm text-sm hover:underline">
        <span className="size-2.5 shrink-0 rounded-full" style={{background:a.fill}} aria-hidden="true"/>
        <span className="min-w-0 truncate text-muted-foreground" title={a.name}>{a.name}</span>
        <span className="ml-auto shrink-0 font-medium tabular-nums">{manager?homeCedi(a.value):number.format(a.value)}</span>
      </Link>)}
    </CardFooter>}
  </Card>;
}

export function OrbynHome() {
  const profile=useAuthStore(s=>s.profile);
  const manager=profile?.role==="manager"&&profile.active===true;
  const missionStaff=useHomeMissionsViewer();
  const day=useMissionsDay();
  const canOpenCalls=profile?.active===true&&isWorkspaceEnabled("staff",profile);
  const satisfaction=staffSatisfactionEnabled&&profile?.key&&profile.role==="agent"&&profile.active===true
    ?<StaffSatisfaction key={`satisfaction:${profile.key}`} staffKey={profile.key}/>:undefined;
  const first=profile?.name?.trim().split(/\s+/)[0]||"there";
  return <main className={styles.home} data-palmstead-single-home data-orbyn-home="preview">
    <header className={styles.toolbar}>
      <SidebarTrigger aria-label="Toggle sidebar"/>
      <button type="button" className={styles.search} aria-label="Search Palmstead" onClick={()=>window.dispatchEvent(new Event("palmstead:open-global-search"))}><Search size={17} aria-hidden="true"/> <span>Search</span></button>
      <ThemeSwitcher/>
    </header>
    <div className="space-y-6">
      <PageHeader title={`Welcome back, ${first} 👋`} description="Your pipeline, approved collections and upcoming work.">
        <div className="ml-auto grid min-w-0 max-w-full justify-items-stretch gap-1.5">
          <ReferencePeriodPicker/>
          {canOpenCalls&&profile?.key&&<PersonalCallMission key={profile.key} staffKey={profile.key} day={day}/>}
        </div>
      </PageHeader>
      <HomeCompanyNews/>
      <OverviewStats manager={manager}/>
      {missionStaff&&<HomeMissionsOperations key={missionStaff} staffKey={missionStaff} questHabit satisfaction={satisfaction}/>}
      <div className="grid gap-4 lg:grid-cols-3">
        <RevenuePanel/>
        <PipelinePanel manager={manager}/>
      </div>
      {!missionStaff && <div className="grid items-start gap-4 sm:grid-cols-2"><WorkspaceHome missionsInHeader placement="schedule"/>{satisfaction}</div>}
      <section aria-label="Field operations" className="grid items-start gap-4 sm:grid-cols-2">
        <WorkspaceHome missionsInHeader placement="visits"/>
        {profile?.key && profile.active===true && <BannerOverview/>}
      </section>
    </div>
  </main>;
}
