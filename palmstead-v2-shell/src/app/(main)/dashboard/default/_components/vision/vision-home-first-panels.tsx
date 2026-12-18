"use client";

// Vision UI Dashboard Free React: MiniStatisticsCard, WelcomeMark, SatisfactionRate.
// Copyright Creative Tim and Simmmple; MIT, upstream 78762699ec3de2882dda9ee9ea3bec164fc94f88.
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Banknote, CircleDollarSign, Hourglass, Meh, Users, type LucideIcon } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { useOverviewLeads } from "@/lib/palmstead/use-manager-overview";
import { requireSupabase } from "@/lib/supabase.client";
import { homeMetricHref } from "@/lib/palmstead/home-drilldown";
import { bands, categories, displayMonth, parseManagementMeter, parseMeter, staffSatisfactionEnabled } from "@/webnext/features/sve-management/lib/meterSummary";
import { readVisionLeadCount, readVisionReceived, visionMonthWindows } from "./first-row-data";
import { previousHomeDateScope,type HomeDateScope } from "./reference-period";
import { formatVisionKpiComparison, visionComparisonPeriodLabel } from "./vision-kpi-comparison";
import { FullyPaidVerificationError, readVisionFullyPaid } from "./vision-fully-paid";
import styles from "./vision-home-layout.module.css";
import emotion from "./vision-satisfaction.module.css";

type Viewer = { active: boolean; role: "agent"|"manager"; staffKey: string };
const amount = new Intl.NumberFormat("en-GH",{ minimumFractionDigits:2, maximumFractionDigits:2 });
const cash = (value:number) => `GH₵ ${amount.format(value)}`;
const whole = new Intl.NumberFormat("en-GH");

function Stat({ label,value,hint,icon:Icon,href,trend,explanation }: {label:string;value:string;hint:string;icon:LucideIcon;href?:string;trend?:number;explanation?:string}) {
  const contents=<><div><p className={styles.subtle}>{label}</p><p className={styles.metricValue} data-long-value={value.length>15?"true":undefined}>{value}</p><p className={styles.kpiHint} title={explanation} data-direction={trend===undefined?"none":trend<0?"down":trend>0?"up":"none"}>{hint}</p></div><span className={styles.iconTile}><Icon size={21} aria-hidden="true"/></span></>;
  return href?<Link href={href} className={`${styles.surface} ${styles.stat} ${styles.statLink}`}>{contents}</Link>:<div className={`${styles.surface} ${styles.stat}`}>{contents}</div>;
}

export function useVisionMetrics(viewer:Viewer, reporting:HomeDateScope|null, today:string) {
  const summary=useOverviewLeads();
  const fallback=visionMonthWindows(new Date(today+"T00:00:00Z"));
  const current=reporting??fallback.current;
  const previous=reporting?(previousHomeDateScope(reporting,today)??fallback.previous):fallback.previous;
  const ready=viewer.active&&!!viewer.staffKey;
  const management=viewer.role==="manager";
  // A transfer can make the old owner ineligible for the filtered realtime
  // update. Recheck only the visible Staff Home counts, not cash or balances.
  const leadCount=(period:HomeDateScope|null)=>({
    queryKey:["vision-home-leads-count",viewer.role,viewer.staffKey,period?.from??"all",period?.to??"all"] as const,
    enabled:ready&&(period!==null||(!management&&!reporting)),retry:false,
    ...(management?{}:{refetchInterval:60_000,refetchIntervalInBackground:false,refetchOnWindowFocus:"always" as const}),
    queryFn:({signal}:{signal:AbortSignal})=>readVisionLeadCount(requireSupabase(),viewer,period,signal),
  });
  const created=useQuery(leadCount(current));
  const priorCreated=useQuery(leadCount(previous));
  const staffTotal=useQuery(leadCount(null));
  const periodReceived=(period:HomeDateScope)=>({queryKey:["vision-home-payments-received",viewer.role,viewer.staffKey,period.from,period.to] as const,
    enabled:ready,retry:false,queryFn:({signal}:{signal:AbortSignal})=>readVisionReceived(requireSupabase(),viewer,period,signal)});
  const received=useQuery(periodReceived(current));
  const priorReceived=useQuery(periodReceived(previous));
  const rollup=ready&&!summary.isError&&!summary.isPaused?summary.data:undefined;
  const paidCandidates=rollup?.fullyPaidCandidates;
  const fullyPaidReceipts=useQuery({
    queryKey:["vision-home-fully-paid-receipts",viewer.role,viewer.staffKey,paidCandidates] as const,
    enabled:ready&&Boolean(paidCandidates?.length),retry:false,staleTime:60_000,
    queryFn:({signal})=>readVisionFullyPaid(requireSupabase(),viewer,paidCandidates??[],signal),
  });
  const fullyPaidAmount=paidCandidates?.length===0?0:
    paidCandidates&&fullyPaidReceipts.isSuccess&&!fullyPaidReceipts.isPaused?fullyPaidReceipts.data:undefined;
  // A resolved reconciliation verifies every candidate against approved receipts.
  // A candidate list alone is not proof of how many clients have paid in full.
  const fullyPaidCount=management&&fullyPaidAmount!==undefined?paidCandidates?.length:undefined;
  const fullyPaidValue=management
    ? fullyPaidCount===undefined?"—":whole.format(fullyPaidCount)
    : fullyPaidAmount===undefined?"—":cash(fullyPaidAmount);
  const fullyPaidHint=fullyPaidAmount!==undefined
    ? management?(fullyPaidCount===1?"Client paid in full":"Clients paid in full"):"Approved receipts · paid-in-full clients"
    : fullyPaidReceipts.error instanceof FullyPaidVerificationError&&fullyPaidReceipts.error.reason==="reconciliation"?"Pending reconciliation":
    summary.isError||summary.isPaused||fullyPaidReceipts.isError||fullyPaidReceipts.isPaused?(management?"Count unavailable":"Amount unavailable"):
    "Checking approved receipts…";
  const count=created.isSuccess&&!created.isPaused?created.data:undefined;
  const priorCount=priorCreated.isSuccess&&!priorCreated.isPaused?priorCreated.data:undefined;
  const total=management?rollup?.totalLeads:staffTotal.isSuccess&&!staffTotal.isPaused?staffTotal.data:undefined;
  const payment=received.isSuccess&&!received.isPaused?received.data:undefined;
  const priorPayment=priorReceived.isSuccess&&!priorReceived.isPaused?priorReceived.data:undefined;
  const priorLabel=visionComparisonPeriodLabel(previous,current.from);
  const leadChange=formatVisionKpiComparison(count,priorCount,priorLabel);
  const paymentChange=formatVisionKpiComparison(payment===undefined?undefined:Math.round(payment*100),
    priorPayment===undefined?undefined:Math.round(priorPayment*100),priorLabel);
  const leadHint=leadChange?.hint??(count===undefined
    ?(created.isError||created.isPaused?"Period count unavailable":"Counting records…")
    :(priorCreated.isPending&&!priorCreated.isPaused?"Comparing prior period…":"Prior period unavailable"));
  const paymentHint=paymentChange?.hint??(payment===undefined
    ?(received.isError||received.isPaused?"Amount unavailable":"Counting payments…")
    :(priorReceived.isPending&&!priorReceived.isPaused?"Comparing prior period…":"Prior period unavailable"));
  const historicalUnavailable="No verified month-end snapshot is available for this current position.";
  const leadExplanation="Lead trend counts records created during the period that are still visible in this pipeline. It is not a historical count of all leads.";
  const paymentExplanation="Compares approved, non-voided payments recorded for the selected Ghana reporting dates.";
  return [
    <Stat label={reporting?"Leads added":viewer.role==="manager"?"Total Leads":"My Leads"} value={reporting?(count===undefined?"—":whole.format(count)):(total===undefined?"—":whole.format(total))} hint={reporting?leadHint:leadChange?"Added · "+leadHint:"Current pipeline"} trend={leadChange?.percent} explanation={leadExplanation} icon={Users} href={homeMetricHref("leads")}/>,
    <Stat label="Fully Paid" value={fullyPaidValue} hint={fullyPaidHint} explanation={management?"Current clients paid in full, verified against approved, non-voided receipts.":"Net approved, non-voided receipts for current paid-in-full clients. This is not a monthly collections figure."} icon={Banknote} href={homeMetricHref("fully-paid")}/>,
    <Stat label="Outstanding" value={rollup?cash(rollup.outstanding):"—"} hint="Current · No historical comparison" explanation={historicalUnavailable} icon={Hourglass} href={homeMetricHref("outstanding")}/>,
    <Stat label="Payments Received" value={payment===undefined?"—":cash(payment)} hint={paymentHint} trend={paymentChange?.percent} explanation={paymentExplanation} icon={CircleDollarSign} href={viewer.role==="manager"?"/dashboard/finance":"/dashboard/pipeline?view=dashboard"}/>,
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
  const manager=viewer.active&&viewer.role==="manager"&&!!viewer.staffKey;
  const team=useQuery({queryKey:["management-staff-satisfaction",viewer.staffKey],enabled:manager&&staffSatisfactionEnabled,retry:false,staleTime:60_000,
    queryFn:async({signal})=>{
      const {data,error}=await requireSupabase().rpc("read_sve_management_meter").abortSignal(signal);
      if(error)throw error;
      return parseManagementMeter(data);
    }});
  const teamView=manager&&team.isSuccess&&!team.isPaused&&team.data?.status==="ready"?team.data:undefined;
  const distribution={positive:0,mixed:0,needs_attention:0};
  if(teamView?.publicationEnabled&&teamView.monthClosed) for(const member of teamView.staff) if(member.status==="published")distribution[member.category]++;
  const total=distribution.positive+distribution.mixed+distribution.needs_attention;
  let offset=0;
  const parts=(["positive","mixed","needs_attention"] as const).filter(key=>distribution[key]>0).map(key=>{
    const portion=100*distribution[key]/total;
    const part={key,offset,size:portion-(total===distribution[key]?0:Math.min(2,portion*.12))};
    offset+=portion;
    return part;
  });
  const label=published?categories[published.category]:view?.status==="withheld"?"Not enough verified feedback":
    manager?(team.isError||team.isPaused?"Feedback unavailable":team.isLoading?"Checking feedback…":total>0?(`${total} ${total===1?"staff summary":"staff summaries"}`):"No team ratings published"):!personal||view?.status==="off"||view?.status==="setup"?"Reporting not enabled":
    meter.isError||meter.isPaused?"Feedback unavailable":meter.isLoading?"Checking feedback…":"Neutral";
  const art=published?({needs_attention:"needs-attention",mixed:"mixed",positive:"positive"} as const)[published.category]:null;
  // Published cohorts supply a category, not a numeric percentage. Keep the ring decorative.
  const contents=<>
    <h2 id="vision-satisfaction-title">Customer Satisfaction</h2><p className={styles.subtle}>Verified customer feedback</p>
    <div className={styles.gaugeGroup}><div className={styles.gauge} aria-hidden="true" data-feedback-band={published?.category}><svg viewBox="0 0 170 170"><circle cx="85" cy="85" r="72" pathLength="100" strokeDasharray={total>0?"100 0":"68 100"}/>{parts.map(part=><circle key={part.key} cx="85" cy="85" r="72" pathLength="100" data-team-band={part.key} strokeDasharray={`${part.size} 100`} strokeDashoffset={-part.offset}/>)}</svg><span className={styles.gaugeGlyph} data-face={published?.category==="needs_attention"?"concern":published?.category??"neutral"}>
      {art?<span className={emotion.art} aria-hidden="true" style={{backgroundImage:`url('/satisfaction-meter/${art}-still.webp')`}}/>:<Meh size={42}/>}
    </span></div>
    <div className={styles.gaugeReadout}><div role="status" className={emotion.readout}><strong>{label}</strong>{!published&&label==="Neutral"&&<small>Waiting for verified feedback</small>}{published&&<small>{bands[published.responseBand]} verified · {displayMonth(published.month)}</small>}{total>0&&teamView?.month&&<small>{displayMonth(teamView.month)} · Published staff bands</small>}</div></div></div>
    {total>0&&<ul className={emotion.legend} aria-label="Published staff rating categories">{parts.map(({key})=><li key={key} data-team-band={key}><span aria-hidden="true"/>{categories[key]}: {distribution[key]}</li>)}</ul>}
    {manager&&<span className={emotion.linkText}>Open Staff Satisfaction <ArrowRight size={15} aria-hidden="true"/></span>}
  </>;
  const className=`${styles.surface} ${styles.satisfactionCard} ${emotion.card}`;
  return manager
    ?<Link className={className} href="/dashboard/site-visits/experience/staff-satisfaction" aria-labelledby="vision-satisfaction-title">{contents}</Link>
    :<article className={className} aria-labelledby="vision-satisfaction-title">{contents}</article>;
}
