"use client";

// Adapted from Vision UI Free React ReferralTracking, OrdersOverview and TimelineItem.
// Creative Tim / Simmmple, MIT; upstream 78762699ec3de2882dda9ee9ea3bec164fc94f88.
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, CalendarDays, CircleCheck, Ellipsis, MapPin, Navigation } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { requireSupabase } from "@/lib/supabase.client";
import { homeMetricHref, pipelineGroupHref } from "@/lib/palmstead/home-drilldown";
import { useOverviewPipeline } from "@/lib/palmstead/use-manager-overview";
import { homeUpcomingVisitCountKey, homeUpcomingVisitRowsKey, readHomeUpcomingVisitCount, readHomeUpcomingVisitRows } from "../home-visit-count";
import { useMissionsDay } from "../home-missions-operations";
import { homeUpcomingVisitsHref, homeUpcomingVisitsWindow } from "@/webnext/features/site-visits/lib/upcomingVisitWindow";
import { useSessionStore } from "@/webnext/auth/useSessionStore";
import { visionCountChange, visionMonthWindows } from "./first-row-data";
import { type HomeDateScope } from "./reference-period";
import { homeCedi } from "../home-currency";
import styles from "./vision-home-layout.module.css";

const whole=new Intl.NumberFormat("en-GH");
const percent=new Intl.NumberFormat("en-GH",{style:"percent",signDisplay:"exceptZero",maximumFractionDigits:1});
const compact=new Intl.NumberFormat("en-GH",{notation:"compact",maximumFractionDigits:1});
const compactCedi=new Intl.NumberFormat("en-GH",{notation:"compact",maximumFractionDigits:2});
const visitDate=new Intl.DateTimeFormat("en-GH",{weekday:"short",day:"numeric",month:"short",timeZone:"Africa/Accra"});
const chartColors=["#05cbee","#0075ff","#5747ed","#26c48c","#ffbc57","#ed7293"];
const stages:Record<string,string>={"1":"New","2A":"Site visit stage","2B":"Reserved","3":"Documents","4":"Closed",Lost:"Lost"};

export function VisionPipeline({active:canOpen,manager}:{active:boolean;manager:boolean}) {
  const q=useOverviewPipeline(manager);
  const ready=q.isReady&&!q.isError&&!!q.data;
  const items=manager?q.byAgent.map(r=>({id:r.key,label:r.key==="company"?"Company Leads":r.name,value:r.value})):
    (q.data?.stageFunnel??[]).map(r=>({id:r.stage,label:stages[r.stage]??r.stage,value:r.count}));
  const active=items.filter(r=>Number.isFinite(r.value)&&r.value>0);
  const top=active.length>6?active.slice(0,5):active;
  const ring=active.length>6?[...top,{id:"visual-other",label:"Other agents",value:active.slice(5).reduce((a,r)=>a+r.value,0)}]:top;
  const sum=ring.reduce((a,r)=>a+r.value,0);
  let cursor=0;
  const slices=ring.map((r,i)=>{const slice={...r,color:chartColors[i],start:cursor,length:r.value/sum*100};cursor+=slice.length;return slice;});
  const total=q.data?.totalLeads??0;
  const pipelineValue=q.data?.pipelineValue??0;
  const group=manager?"team":"stages";
  const breakdown=manager
    ?[...(q.byAgent.some(r=>r.key==="company")?q.byAgent:[...q.byAgent,{key:"company",name:"Company Leads",leadCount:0,value:0}])].sort((a,b)=>a.key==="company"?-1:b.key==="company"?1:a.name.localeCompare(b.name))
    :[];
  const display=ready?(manager?`GH₵ ${compact.format(pipelineValue)}`:whole.format(total)):"—";
  return <section className={`${styles.surface} ${styles.pipelineCard}`} aria-labelledby="vision-pipeline-title">
    <header className={styles.panelHeading}><h2 id="vision-pipeline-title">Pipeline at a Glance</h2>{canOpen&&<Link className={styles.panelAction} href={homeMetricHref("leads")} aria-label="Open pipeline"><Ellipsis size={20} aria-hidden="true"/></Link>}</header>
    <div className={styles.pipelineBody}>
      <div className={styles.pipelineInsets} aria-label="Current pipeline totals">
        <PipelineTile canOpen={canOpen} label="Total leads" value={ready?whole.format(total):"—"}/>
        <PipelineTile canOpen={canOpen} label="Pipeline value · GHS" value={ready?compactCedi.format(pipelineValue):"—"} exact={ready?homeCedi(pipelineValue):undefined}/>
      </div>
      <div className={styles.pipelineRing}>
        <svg viewBox="0 0 200 200" aria-hidden="true"><circle className={styles.ringTrack} cx="100" cy="100" r="82" pathLength="100"/>
          {ready&&slices.length>0&&<circle className={styles.ringGlint} cx="100" cy="100" r="94" pathLength="100" strokeDasharray="12 88"/>}
          {ready&&slices.map(r=><circle className={styles.ringSegment} key={r.id} cx="100" cy="100" r="82" pathLength="100" stroke={r.color} strokeDasharray={`${r.length} 100`} strokeDashoffset={-r.start}/>)}
        </svg>
        <div className={styles.ringValue}><strong>{display}</strong><small>{manager?"Pipeline value":"Leads"}</small></div>
      </div>
    </div>
    {ready?<ul className={styles.pipelineLegend} aria-label={manager?"Company and staff breakdown":"Lead stage breakdown"}>{(manager?breakdown.map(r=>({id:r.key,label:r.key==="company"?"Company Leads":r.name,value:r.value,count:r.leadCount})):items.map(r=>({...r,count:r.value}))).map((r,index)=><li key={r.id}>
      <i style={{background:slices.find(s=>s.id===r.id)?.color??chartColors[index%chartColors.length]}} aria-hidden="true"/>
      <Link href={pipelineGroupHref(group,r.id)}>{r.label}</Link>
      <span>{manager?<>{whole.format(r.count)} · {homeCedi(r.value)}</>:whole.format(r.value)}</span>
    </li>)}</ul>:<p className={styles.subtle} role="status">{ready?"No pipeline activity yet.":q.isLoading?"Loading pipeline…":"Pipeline unavailable."}</p>}
  </section>;
}

function PipelineTile({canOpen,label,value,exact}:{canOpen:boolean;label:string;value:string;exact?:string}) {
  const content=<><span className={styles.pipelineTileLabel}>{label}</span><strong className={styles.pipelineTileValue} aria-hidden={exact?true:undefined}>{value}</strong>{exact&&<span className={styles.exactTip}>{exact}</span>}</>;
  return canOpen
    ?<Link href={homeMetricHref("leads")} className={styles.pipelineTile}>{content}</Link>
    :<div className={styles.pipelineTile}>{content}</div>;
}

const icons=[CalendarDays,MapPin,Navigation];
export function VisionUpcomingVisits({staffKey,manager}:{staffKey:string;manager:boolean}) {
  const demo=useSessionStore(s=>s.demoMode);
  const start=useMissionsDay();
  const {until}=homeUpcomingVisitsWindow(start);
  const scope={agentKey:staffKey,allVisible:manager,start,until};
  const enabled=!!staffKey&&!demo;
  const count=useQuery({queryKey:homeUpcomingVisitCountKey(scope,false),enabled,queryFn:({signal})=>readHomeUpcomingVisitCount(requireSupabase(),scope,signal)});
  const rows=useQuery({queryKey:homeUpcomingVisitRowsKey(scope,false),enabled,queryFn:({signal})=>readHomeUpcomingVisitRows(requireSupabase(),scope,signal)});
  const windows=visionMonthWindows(new Date(start+"T00:00:00Z"));
  const bookings=useQuery({
    queryKey:["weekSiteVisits","vision-bookings-mtd",staffKey,manager,start],enabled,retry:false,
    queryFn:async({signal})=>{
      const db=requireSupabase();
      async function read(window:HomeDateScope) {
        const end=new Date(Date.parse(window.to+"T00:00:00Z")+86_400_000).toISOString();
        const q=db.from("site_visits").select("id",{head:true,count:"exact"}).is("deleted_at",null)
          .gte("created_at",window.from+"T00:00:00Z").lt("created_at",end);
        if(!manager)q.eq("agent_key",staffKey);
        const {count,error}=await q.abortSignal(signal);
        if(error||typeof count!=="number"||!Number.isSafeInteger(count)||count<0)throw new Error("Booking totals unavailable.");
        return count;
      }
      const [current,previous]=await Promise.all([read(windows.current),read(windows.previous)]);
      return {current,change:visionCountChange(current,previous).percent};
    },
  });
  const comparison=bookings.isSuccess&&!bookings.isPaused?bookings.data:undefined;
  const list=rows.isSuccess&&!rows.isPaused?rows.data:undefined;
  const total=count.isSuccess&&!count.isPaused?count.data:undefined;
  return <section className={styles.surface} aria-labelledby="vision-visits-title">
    <header className={styles.panelHeading}><h2 id="vision-visits-title">Upcoming Site Visits</h2><Link href={homeUpcomingVisitsHref} className={styles.panelAction} aria-label="Open upcoming Site Visits"><ArrowUpRight size={18} aria-hidden="true"/></Link></header>
    <p className={styles.visitSubtitle}>{total!==undefined&&<CircleCheck size={15} aria-hidden="true"/>}
    {total===undefined?(manager?"Company schedule":"My schedule"):`${total} ${manager?"company":"of my"} ${total===1?"visit":"visits"} in the next 7 days`}</p>
    {comparison&&<p className={styles.bookingChange}>{manager?"Company bookings":"My bookings"}: <strong>{comparison.current}</strong> this month{comparison.change===null?" · No prior-month baseline":` · ${percent.format(comparison.change/100)} vs same period last month`}</p>}
    {!list?<p className={styles.subtle} role="status">{rows.isError||rows.isPaused?"Upcoming visits unavailable.":enabled?"Loading upcoming visits…":"No visit data for this view."}</p>:
      list.length===0?<p className={styles.subtle}>No upcoming visits in the next 7 days.</p>:
      <><ol className={styles.visitTimeline}>{list.map((v,index)=>{const Icon=icons[index%icons.length];const date=new Date(v.date+"T00:00:00Z");
        return <li key={v.id}><span className={styles.timelineIcon}><Icon size={16} aria-hidden="true"/></span>
          <Link href={`/dashboard/site-visits/${encodeURIComponent(v.id)}`}><strong>{v.name}</strong><time dateTime={v.date}>{Number.isFinite(+date)?visitDate.format(date):v.date}{v.time?` · ${v.time}`:""}</time>{v.site&&<small>{v.site}</small>}</Link>
        </li>;})}</ol>{total!==undefined&&total>list.length&&<p className={styles.subtle}>Showing {list.length} of {total} visits.</p>}</>}
  </section>;
}
