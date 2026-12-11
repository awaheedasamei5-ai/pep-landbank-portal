"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { SiteVisitRouteLink } from '@/webnext/features/site-visits/components/SiteVisitRouteLink';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { jsPDF } from 'jspdf';
import { Check, Download, LoaderCircle } from 'lucide-react';
import { SiteVisitBackLink } from '@/webnext/features/site-visits/components/SiteVisitBackLink';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { requireSupabase } from '@/lib/supabase.client';
import { useAuthStore } from '@/stores/auth/auth-store';
import { pdfBrandedHeader, pdfReportFooter, pdfSectionTitle } from '@/webnext/shared/lib/pdfReport';
import { visitClientPool, visitClientPoolLabels, type VisitClientPool as PipelinePool } from '@/webnext/features/site-visits/lib/visitClientPool';
import { allPages, readByIds } from '@/webnext/features/site-visits/lib/reportPaging';
import { visitFollowThrough } from '@/webnext/features/site-visits/lib/visitFollowThrough';
import { visitReviewQueue } from '@/webnext/features/site-visits/lib/visitReviewQueue';

type Visit = {
  id:string; agent_key:string; agent_name:string; name:string; site:string|null;
  visit_date:string; visit_time:string|null; status:string|null; source:string|null;
  attended:boolean|null; deleted_at:string|null; feedback_after:string|null;
  lead_id:string|null; client_pool?:string; rescheduled_at:string|null; created_at:string;
};
type Staff = {agent_key:string;name:string;active:boolean};
type Invite = {id:string;site_visit_id:string;sent_at:string|null;submitted_at:string|null};
type Survey = {id:string;invite_id:string;created_at:string;overall_rating:number|null;nps_score:number|null;purchase_intent:string|null};
type ApprovedPayment = {id:string;lead_id:string;amount:number;payment_date:string};
type VisitAllocation = {visit_id:string;agent_key:string;lead_id:string|null;amount:number;charge_pool:string;charge_agent_key:string|null};
type DayForm = {
  id:string;week_start:string;visit_date:string|null;status:string;approved_by:string|null;finalized_at:string|null;actual_submitted_at:string|null;
  vehicle_rental_est:number|null;drivers_tip_est:number|null;fuel_est:number|null;refreshment_est:number|null;tnt_est:number|null;
  vehicle_rental_act:number|null;drivers_tip_act:number|null;fuel_act:number|null;refreshment_act:number|null;tnt_act:number|null;
};
type VisitData = {visits:Visit[];staff:Staff[];invites:Invite[];surveys:Survey[];payments:ApprovedPayment[];allocations:VisitAllocation[];forms:DayForm[]};
type Outcome = 'all'|'attended'|'not-attended'|'cancelled'|'pending';

const countOption = (count: boolean) => count ? { count: 'exact' as const } : undefined;
const recordId = (row: { id: string }) => row.id;
const FORM_COLUMNS = 'id,week_start,visit_date,status,approved_by,finalized_at,actual_submitted_at,vehicle_rental_est,drivers_tip_est,fuel_est,refreshment_est,tnt_est,vehicle_rental_act,drivers_tip_act,fuel_act,refreshment_act,tnt_act';

async function loadVisits(key:string,manager:boolean,from:string,to:string,staffKey:string,signal:AbortSignal):Promise<VisitData>{
  const db=requireSupabase();
  const scope=manager?staffKey:key;
  const [visits,staff,datedForms,legacyForms]=await Promise.all([
    allPages<Visit>('visit records',recordId,(a,b,count)=>{
      let q=db.from('site_visits').select('id,agent_key,agent_name,name,site,visit_date,visit_time,status,source,attended,deleted_at,feedback_after,lead_id,client_pool,rescheduled_at,created_at',countOption(count)).gte('visit_date',from).lte('visit_date',to).order('visit_date',{ascending:false}).order('id');
      if(scope) q=q.eq('agent_key',scope);
      return q.range(a,b).abortSignal(signal);
    }),
    manager?allPages<Staff>('staff directory',(row)=>row.agent_key,(a,b,count)=>db.from('profiles').select('agent_key,name,active',countOption(count)).neq('role','manager').order('name').order('agent_key').range(a,b).abortSignal(signal)):Promise.resolve([] as Staff[]),
    manager?allPages<DayForm>('dated forms',recordId,(a,b,count)=>db.from('weekly_visit_forms').select(FORM_COLUMNS,countOption(count)).gte('visit_date',from).lte('visit_date',to).order('visit_date',{ascending:false}).order('id').range(a,b).abortSignal(signal)):Promise.resolve([] as DayForm[]),
    manager?allPages<DayForm>('legacy forms',recordId,(a,b,count)=>db.from('weekly_visit_forms').select(FORM_COLUMNS,countOption(count)).is('visit_date',null).gte('week_start',weekOf(from)).lte('week_start',to).order('week_start',{ascending:false}).order('id').range(a,b).abortSignal(signal)):Promise.resolve([] as DayForm[]),
  ]);
  const visitIds=visits.map((v)=>v.id);
  const leadIds=[...new Set(visits.map((v)=>v.lead_id).filter((id):id is string=>!!id))];
  const invitationsAndSurveys=readByIds(visitIds,(ids)=>allPages<Invite>('experience invitations',recordId,(a,b,count)=>
    db.from('site_visit_experience_invites').select('id,site_visit_id,sent_at,submitted_at',countOption(count)).in('site_visit_id',ids).order('id').range(a,b).abortSignal(signal),
  )).then(async (invites)=>({
    invites,
    surveys:await readByIds(invites.map((invite)=>invite.id),(ids)=>allPages<Survey>('experience responses',recordId,(a,b,count)=>
      db.from('site_visit_experience_submissions').select('id,invite_id,created_at,overall_rating,nps_score,purchase_intent',countOption(count)).in('invite_id',ids).order('id').range(a,b).abortSignal(signal),
    )),
  }));
  const [{invites,surveys},allocations,payments]=await Promise.all([
    invitationsAndSurveys,
    readByIds(visitIds,(ids)=>allPages<VisitAllocation>('cost allocations',(row)=>row.visit_id,(a,b,count)=>
      db.from('site_visit_cost_allocations').select('visit_id,agent_key,lead_id,amount,charge_pool,charge_agent_key',countOption(count)).in('visit_id',ids).order('visit_id').range(a,b).abortSignal(signal),
    )),
    readByIds(leadIds,(ids)=>allPages<ApprovedPayment>('approved payments',recordId,(a,b,count)=>
      db.from('payments').select('id,lead_id,amount,payment_date',countOption(count)).eq('status','approved').in('lead_id',ids).order('id').range(a,b).abortSignal(signal),
    )),
  ]);
  const byVisit = new Map(visits.map((visit) => [visit.id, visit]));
  for (const charge of allocations) {
    const visit = byVisit.get(charge.visit_id);
    if (!visit || charge.charge_pool !== pipelinePool(visit)
      || charge.charge_agent_key !== (charge.charge_pool === 'personal' ? visit.agent_key : null)) {
      throw new Error('Visit ownership and cost records do not match yet. Retry the report.');
    }
  }
  return {visits,staff,invites,surveys,payments,allocations,forms:[...datedForms,...legacyForms]};
}
function pipelinePool(visit:Visit):PipelinePool{
  return visitClientPool(visit.client_pool,visit.lead_id);
}
function pipelinePoolLabel(pool:PipelinePool){
  return visitClientPoolLabels[pool];
}
function outcome(v:Visit):Exclude<Outcome,'all'>{
  if(v.deleted_at) return 'cancelled';
  if(v.attended===true) return 'attended';
  if(v.attended===false) return 'not-attended';
  return 'pending';
}
function outcomeLabel(value:Exclude<Outcome,'all'>):string{
  return {'attended':'Attended','not-attended':'Did not attend',cancelled:'Cancelled',pending:'Unconfirmed'}[value];
}
function percent(part:number,total:number){return total?((part/total)*100).toFixed(1)+'%':'—';}
function ghs(amount:number){return `GHS ${amount.toLocaleString('en-GH',{minimumFractionDigits:2,maximumFractionDigits:2})}`;}
function weekOf(day:string){
  const d=new Date(day+'T00:00:00Z');
  d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);
  return d.toISOString().slice(0,10);
}
function previousPeriod(from:string,to:string):{from:string;to:string}{
  const start=new Date(`${from}T00:00:00Z`);
  const end=new Date(`${to}T00:00:00Z`);
  const days=Math.round((end.getTime()-start.getTime())/86400000)+1;
  const priorEnd=new Date(start.getTime()-86400000);
  const priorStart=new Date(priorEnd.getTime()-(days-1)*86400000);
  return {from:priorStart.toISOString().slice(0,10),to:priorEnd.toISOString().slice(0,10)};
}
function changeLabel(current:number,previous:number):string{
  const difference=current-previous;
  return `${difference>0?'+':''}${difference} vs previous period`;
}
const COST_CATEGORIES=[
  ['Vehicle rental','vehicle_rental_est','vehicle_rental_act'],
  ["Driver's tip",'drivers_tip_est','drivers_tip_act'],
  ['Fuel','fuel_est','fuel_act'],
  ['Refreshment','refreshment_est','refreshment_act'],
  ['Staff travel and transport','tnt_est','tnt_act'],
] as const;
function logisticsFor(visits:Visit[],forms:DayForm[]){
  const activeDays=new Set(visits.filter((visit)=>!visit.deleted_at).map((visit)=>visit.visit_date));
  const activeWeeks=new Set([...activeDays].map(weekOf));
  const legacyForms=forms.filter((form)=>!form.visit_date&&activeWeeks.has(form.week_start));
  const matching=forms.filter((form)=>form.visit_date&&activeDays.has(form.visit_date));
  const coveredDays=new Set(matching.map((form)=>form.visit_date));
  const isApprovedActual=(form:DayForm)=>form.status==='Finalized'&&!!form.approved_by&&!!form.actual_submitted_at;
  const approvedForms=matching.filter(isApprovedActual);
  const approvedDays=new Set(approvedForms.map((form)=>form.visit_date));
  const legacyUnconfirmedDays=new Set(matching.filter((form)=>form.status==='Finalized'&&!form.actual_submitted_at).map((form)=>form.visit_date));
  const categories=COST_CATEGORIES.map(([label,estimatedKey,actualKey])=>({
    label,
    estimated:matching.reduce((sum,form)=>sum+Number(form[estimatedKey]??0),0),
    enteredActual:matching.reduce((sum,form)=>sum+Number(form[actualKey]??0),0),
    approvedActual:approvedForms.reduce((sum,form)=>sum+Number(form[actualKey]??0),0),
  }));
  return {
    activeDays:activeDays.size,coveredDays:coveredDays.size,missingDays:activeDays.size-coveredDays.size,
    approvedDays:approvedDays.size,unconfirmedActualDays:activeDays.size-approvedDays.size,legacyUnconfirmedDays:legacyUnconfirmedDays.size,
    undatedLegacyForms:legacyForms.length,undatedLegacyEstimates:legacyForms.reduce((sum,form)=>sum+COST_CATEGORIES.reduce((part,[,estimatedKey])=>part+Number(form[estimatedKey]??0),0),0),
    categories,
    estimated:categories.reduce((sum,row)=>sum+row.estimated,0),
    enteredActual:categories.reduce((sum,row)=>sum+row.enteredActual,0),
    approvedActual:categories.reduce((sum,row)=>sum+row.approvedActual,0),
  };
}
function nextY(doc:jsPDF,y:number){
  const bottom=(doc as jsPDF&{lastAutoTable?:{finalY:number}}).lastAutoTable?.finalY??y;
  if(bottom>245){doc.addPage();return 20}
  return bottom+12;
}

function groupBy<T>(rows: T[] | undefined, keyOf: (value: T) => string) {
  const groups = new Map<string,T[]>();
  for (const row of rows??[]) {
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key,[row]);
  }
  return groups;
}

function indexEvidence(data:VisitData|undefined){
  return {
    inviteByVisit:groupBy(data?.invites,(invite)=>invite.site_visit_id),
    submissions:new Map((data?.surveys??[]).map((survey)=>[survey.invite_id,survey])),
    paymentByLead:groupBy(data?.payments,(payment)=>payment.lead_id),
    allocationByVisit:new Map((data?.allocations??[]).map((row)=>[row.visit_id,row])),
  };
}

function evidence(visits:Visit[],{inviteByVisit,submissions,paymentByLead,allocationByVisit}:ReturnType<typeof indexEvidence>){
  const surveyRows:Survey[]=[];
  const paidPayments=new Map<string,ApprovedPayment>();
  let attributedCost=0;
  let invited=0,responded=0,linkedAttended=0,linkedAttendedPaid=0,linkedAttendedWithoutCost=0,costedVisits=0,attendedWithoutCost=0;
  for(const visit of visits){
    const invites=inviteByVisit.get(visit.id)??[];
    if(invites.some((invite)=>!!invite.sent_at)) invited++;
    const responses=invites.map((invite)=>submissions.get(invite.id)).filter((row):row is Survey=>!!row);
    if(responses.length){responded++;surveyRows.push(...responses);}
    if(outcome(visit)!=='attended')continue;
    const allocation=allocationByVisit.get(visit.id);
    if(allocation){costedVisits++;attributedCost+=Number(allocation.amount||0)}
    else attendedWithoutCost++;
    if(!visit.lead_id)continue;
    linkedAttended++;
    const later=(paymentByLead.get(visit.lead_id)??[]).filter((payment)=>payment.payment_date>=visit.visit_date);
    if(later.length)linkedAttendedPaid++;
    for(const payment of later) paidPayments.set(payment.id,payment);
    if(!allocation)linkedAttendedWithoutCost++;
  }
  const ratings=surveyRows.map((row)=>Number(row.overall_rating)).filter((value)=>Number.isFinite(value)&&value>0);
  const scores=surveyRows.filter((row)=>row.nps_score!==null).map((row)=>Number(row.nps_score)).filter((value)=>Number.isFinite(value)&&value>=0&&value<=10);
  const intentCounts=[...surveyRows.reduce((items,row)=>{const label=row.purchase_intent?.trim()||'Not answered';items.set(label,(items.get(label)??0)+1);return items;},new Map<string,number>()).entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0]));
  const nps=scores.length?Math.round((scores.filter((v)=>v>=9).length-scores.filter((v)=>v<=6).length)*100/scores.length):null;
  return {invited,responded,surveyResponses:surveyRows.length,ratings:ratings.length,averageRating:ratings.length?ratings.reduce((sum,value)=>sum+value,0)/ratings.length:null,nps,npsResponses:scores.length,intentCounts,linkedAttended,linkedAttendedPaid,linkedAttendedWithoutCost,costedVisits,attendedWithoutCost,approvedCash:[...paidPayments.values()].reduce((sum,row)=>sum+Number(row.amount||0),0),attributedCost};
}

export function SiteVisitReportsScreen(){
  const profile=useAuthStore((s)=>s.profile);
  const queryClient=useQueryClient();
  const manager=profile?.role==='manager';
  const activeKey=profile?.active?profile.key:undefined;
  const today=new Date().toLocaleDateString('en-CA',{timeZone:'Africa/Accra'});
  const [from,setFrom]=useState(today.slice(0,7)+'-01');
  const [to,setTo]=useState(today);
  const [rangeReady,setRangeReady]=useState(false);
  const [staffKey,setStaffKey]=useState('');
  const [site,setSite]=useState('');
  const [source,setSource]=useState('');
  const [status,setStatus]=useState<Outcome>('all');
  const [linkFilter,setLinkFilter]=useState<'all'|'linked'|'unlinked'>('all');
  const [selectedPool,setPoolFilter]=useState<'all'|PipelinePool|null>(null);
  const poolFilter=selectedPool??(manager?'all':'personal');
  const [surveyFilter,setSurveyFilter]=useState<'all'|'invited'|'submitted'|'missing'>('all');
  const [intentSearch,setIntentSearch]=useState('');
  const [paymentFilter,setPaymentFilter]=useState<'all'|'later'|'none'|'unassessable'>('all');
  const [compare,setCompare]=useState(false);
  const [pdfSections,setPdfSections]=useState({summary:true,trend:true,evidence:true,actions:true,logistics:true,cohorts:false,register:true});
  const [pdfBusy,setPdfBusy]=useState(false);
  const [pdfError,setPdfError]=useState('');
  const [pdfReady,setPdfReady]=useState(false);
  const downloadLock=useRef(false);
  const [registerPage,setRegisterPage]=useState(0);
  useEffect(()=>{
    const params=new URLSearchParams(window.location.search);
    const urlFrom=params.get('from');
    const urlTo=params.get('to');
    const isDate=(value:string|null)=>!!value&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`))&&new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)===value;
    if(isDate(urlFrom)&&isDate(urlTo)&&urlFrom!<=urlTo!){setFrom(urlFrom!);setTo(urlTo!);}
    setRangeReady(true);
  },[]);
  useEffect(()=>{
    if(!rangeReady)return;
    const params=new URLSearchParams(window.location.search);
    if(params.get('from')===from&&params.get('to')===to)return;
    params.set('from',from);
    params.set('to',to);
    window.history.replaceState(window.history.state,'',`${window.location.pathname}?${params.toString()}${window.location.hash}`);
  },[from,to,rangeReady]);
  const valid=!!from&&!!to&&from<=to;
  const report=useQuery({queryKey:['site-visit-report',activeKey,manager,from,to,staffKey],queryFn:({signal})=>loadVisits(profile!.key,manager,from,to,staffKey,signal),enabled:!!activeKey&&valid&&rangeReady,staleTime:60000,retry:false});
  const priorPeriod=useMemo(()=>valid?previousPeriod(from,to):null,[from,to,valid]);
  const priorReport=useQuery({queryKey:['site-visit-report',activeKey,manager,priorPeriod?.from,priorPeriod?.to,staffKey],queryFn:({signal})=>loadVisits(profile!.key,manager,priorPeriod!.from,priorPeriod!.to,staffKey,signal),enabled:!!activeKey&&!!priorPeriod&&compare&&rangeReady,staleTime:60000,retry:false});
  useEffect(()=>{
    if(!activeKey)return;
    const db=requireSupabase();
    let timer:number|undefined;
    const refresh=()=>{window.clearTimeout(timer);timer=window.setTimeout(()=>{void queryClient.invalidateQueries({queryKey:['site-visit-report',activeKey]});},250);};
    const channel=db.channel(`site-visit-report-${activeKey}`)
      .on('postgres_changes',{event:'*',schema:'public',table:'site_visits'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'site_visit_experience_invites'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'site_visit_experience_submissions'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'payments'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'client_cost_attributions'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'site_visit_cost_allocations'},refresh)
      .on('postgres_changes',{event:'*',schema:'public',table:'weekly_visit_forms'},refresh)
      .subscribe();
    return ()=>{window.clearTimeout(timer);void db.removeChannel(channel)};
  },[activeKey,queryClient]);
  const visits=report.data?.visits??[];
  const surveyStatusByVisit=useMemo(()=>{
    const result=new Map<string,'Invited'|'Submitted'>();
    const submittedInvites=new Set((report.data?.surveys??[]).map((survey)=>survey.invite_id));
    for(const invite of report.data?.invites??[]){
      if(submittedInvites.has(invite.id)) result.set(invite.site_visit_id,'Submitted');
      else if(invite.sent_at&&result.get(invite.site_visit_id)!=='Submitted') result.set(invite.site_visit_id,'Invited');
    }
    return result;
  },[report.data]);
  const clientSurveyStatus=(visitId:string)=>surveyStatusByVisit.get(visitId)??'Not sent';
  // Older imported visits can retain a former free-text agent_name. The account
  // key is the ownership source of truth; show the current directory name.
  const agentName=(v:Visit)=>manager
    ? report.data?.staff.find((person)=>person.agent_key===v.agent_key)?.name??v.agent_name
    : profile?.name??v.agent_name;
  const sites=useMemo(()=>[...new Set(visits.map((v)=>v.site?.trim()).filter((v):v is string=>!!v))].sort(),[visits]);
  const sources=useMemo(()=>[...new Set(visits.map((v)=>v.source?.trim()).filter((v):v is string=>!!v))].sort(),[visits]);
  const reportEvidence=useMemo(()=>indexEvidence(report.data),[report.data]);
  const priorEvidence=useMemo(()=>indexEvidence(priorReport.data),[priorReport.data]);
  const matches=(v:Visit,index:ReturnType<typeof indexEvidence>)=>{
    const invites=index.inviteByVisit.get(v.id)??[];
    const responses=invites.map((invite)=>index.submissions.get(invite.id)).filter((row):row is Survey=>!!row);
    const submitted=responses.length>0;
    const assessable=outcome(v)==='attended'&&!!v.lead_id;
    const laterPayment=assessable&&(index.paymentByLead.get(v.lead_id!)??[]).some((payment)=>payment.payment_date>=v.visit_date);
    return (!site||v.site?.trim()===site)&&(!source||v.source?.trim()===source)&&(status==='all'||outcome(v)===status)
      &&(linkFilter==='all'||(linkFilter==='linked' ? !!v.lead_id : !v.lead_id))
      &&(poolFilter==='all'||pipelinePool(v)===poolFilter)
      &&(surveyFilter==='all'||(surveyFilter==='submitted'?submitted:surveyFilter==='invited'?invites.some((invite)=>!!invite.sent_at):!submitted))
      &&(!intentSearch.trim()||responses.some((response)=>response.purchase_intent?.toLocaleLowerCase().includes(intentSearch.trim().toLocaleLowerCase())))
      &&(paymentFilter==='all'||(paymentFilter==='later'?laterPayment:paymentFilter==='none'?assessable&&!laterPayment:!assessable));
  };
  const filtered=useMemo(()=>visits.filter((visit)=>matches(visit,reportEvidence)),[visits,report.data,reportEvidence,site,source,status,linkFilter,poolFilter,surveyFilter,intentSearch,paymentFilter]);
  const priorFiltered=useMemo(()=>(priorReport.data?.visits??[]).filter((visit)=>matches(visit,priorEvidence)),[priorReport.data,priorEvidence,site,source,status,linkFilter,poolFilter,surveyFilter,intentSearch,paymentFilter]);
  const cross=useMemo(()=>evidence(filtered,reportEvidence),[filtered,reportEvidence]);
  const followThrough=useMemo(()=>visitFollowThrough(filtered,report.data),[filtered,report.data]);
  const reviewQueue=useMemo(()=>visitReviewQueue(filtered,today,{
    invites:report.data?.invites??[],surveys:report.data?.surveys??[],
    allocations:report.data?.allocations??[],
  }),[filtered,today,report.data]);
  const priorCross=useMemo(()=>evidence(priorFiltered,priorEvidence),[priorFiltered,priorEvidence]);
  const logistics=useMemo(()=>logisticsFor(filtered,report.data?.forms??[]),[filtered,report.data]);
  const priorCounts=useMemo(()=>({records:priorFiltered.length,attended:priorFiltered.filter((v)=>outcome(v)==='attended').length,unconfirmed:priorFiltered.filter((v)=>outcome(v)==='pending').length,linked:priorFiltered.filter((v)=>!!v.lead_id).length}),[priorFiltered]);
  const counts=useMemo(()=>({
    records:filtered.length,
    attended:filtered.filter((v)=>outcome(v)==='attended').length,
    noShow:filtered.filter((v)=>outcome(v)==='not-attended').length,
    cancelled:filtered.filter((v)=>outcome(v)==='cancelled').length,
    unconfirmed:filtered.filter((v)=>outcome(v)==='pending').length,
    pastUnconfirmed:filtered.filter((v)=>outcome(v)==='pending'&&v.visit_date<today).length,
    withFeedback:filtered.filter((v)=>!!v.feedback_after?.trim()).length,
    linked:filtered.filter((v)=>!!v.lead_id).length,
    rescheduled:filtered.filter((v)=>!!v.rescheduled_at).length,
  }),[filtered,today]);
  const poolCounts=useMemo(()=>filtered.reduce((counts,visit)=>{
    counts[pipelinePool(visit)]++;
    return counts;
  },{personal:0,company:0,unlinked:0,unknown:0}),[filtered,report.data]);
  const activeBookings=counts.records-counts.cancelled;
  const recordedOutcomes=counts.attended+counts.noShow;
  const staffRows=useMemo(()=>{
    const roster=new Map((report.data?.staff??[]).map((staff)=>[staff.agent_key,staff]));
    const byStaff=groupBy(filtered.filter((visit)=>pipelinePool(visit)==='personal'),(visit)=>visit.agent_key);
    const keys=[...new Set([
      ...(manager&&(poolFilter==='all'||poolFilter==='personal')?(staffKey?[staffKey]:(report.data?.staff??[]).map((staff)=>staff.agent_key)):[]),
      ...byStaff.keys(),
    ])];
    return keys.map((key)=>{
      const rows=byStaff.get(key)??[];
      const staff=roster.get(key);
      const name=staff?.name??(rows[0]?agentName(rows[0]):key);
      return {key:'staff:'+key,name:staff&&!staff.active?`${name} (former)`:name,active:staff?.active??false,
        visits:rows.length,attended:rows.filter((v)=>outcome(v)==='attended').length,unknown:rows.filter((v)=>outcome(v)==='pending').length,
        linked:rows.filter((v)=>!!v.lead_id).length,...evidence(rows,reportEvidence)};
    }).sort((a,b)=>b.visits-a.visits||a.name.localeCompare(b.name));
  },[filtered,report.data,reportEvidence,manager,staffKey,poolFilter]);
  // Keep Company and unresolved visit costs visible to Management, never under the recorder.
  const ownershipRows=useMemo(()=>[
    ...staffRows,
    ...(['company','unlinked','unknown'] as const).flatMap((pool)=>{
      const rows=filtered.filter((visit)=>pipelinePool(visit)===pool);
      if(!rows.length)return [];
      return [{key:'pool:'+pool,name:pipelinePoolLabel(pool),active:false,visits:rows.length,attended:rows.filter((v)=>outcome(v)==='attended').length,
        unknown:rows.filter((v)=>outcome(v)==='pending').length,linked:rows.filter((v)=>!!v.lead_id).length,...evidence(rows,reportEvidence)}];
    }),
  ],[staffRows,filtered,reportEvidence]);
  const activeStaffWithoutVisits=manager?staffRows.filter((row)=>row.active&&row.visits===0).length:0;
  const siteRows=useMemo(()=>{
    const groups=new Map<string,Visit[]>();
    for(const visit of filtered){
      const label=visit.site?.trim()||'Site not recorded';
      const rows=groups.get(label)??[];
      rows.push(visit);
      groups.set(label,rows);
    }
    return [...groups.entries()].map(([name,rows])=>{
      const attended=rows.filter((visit)=>outcome(visit)==='attended').length;
      const noShow=rows.filter((visit)=>outcome(visit)==='not-attended').length;
      const active=rows.filter((visit)=>outcome(visit)!=='cancelled').length;
      const summary=evidence(rows,reportEvidence);
      return {name,visits:rows.length,attended,noShow,coverage:percent(attended+noShow,active),linked:rows.filter((visit)=>!!visit.lead_id).length,responded:summary.responded,laterPaid:summary.linkedAttendedPaid,cost:summary.attributedCost,costedVisits:summary.costedVisits,costMissing:summary.attendedWithoutCost,linkedAttended:summary.linkedAttended,cash:summary.approvedCash};
    }).sort((a,b)=>b.visits-a.visits||a.name.localeCompare(b.name));
  },[filtered,reportEvidence]);
  const trend=useMemo(()=>{
    const byWeek=new Map<string,{week:string,visits:number,attended:number}>();
    for(const visit of filtered){
      const week=weekOf(visit.visit_date);
      const item=byWeek.get(week)??{week,visits:0,attended:0};
      item.visits++;
      if(outcome(visit)==='attended') item.attended++;
      byWeek.set(week,item);
    }
    return [...byWeek.values()].sort((a,b)=>a.week.localeCompare(b.week));
  },[filtered]);
  const reportReady=!!activeKey&&rangeReady&&valid&&report.isSuccess&&!report.isFetching;
  const comparisonReady=!compare||priorReport.isSuccess&&!priorReport.isFetching;
  // Compare source/filter identity again after the on-demand PDF libraries load.
  const exportIdentity=useMemo(()=>({}),[activeKey,manager,report.data,reportReady,comparisonReady,priorReport.data,from,to,staffKey,site,source,status,linkFilter,poolFilter,surveyFilter,intentSearch,paymentFilter,compare,pdfSections]);
  const currentExport=useRef<typeof exportIdentity|null>(null);
  useLayoutEffect(()=>{
    currentExport.current=exportIdentity;
    return ()=>{currentExport.current=null;};
  },[exportIdentity]);
  useEffect(()=>{setPdfReady(false);setPdfError('');},[exportIdentity]);

  const registerLastPage=Math.max(0,Math.ceil(filtered.length/50)-1);
  const shownRegisterPage=Math.min(registerPage,registerLastPage);
  const registerRows=filtered.slice(shownRegisterPage*50,(shownRegisterPage+1)*50);
  useEffect(()=>{setRegisterPage(0);},[from,to,staffKey,site,source,status,linkFilter,poolFilter,surveyFilter,intentSearch,paymentFilter]);

  async function download(){
    if(downloadLock.current||!reportReady||!comparisonReady||!report.data||!profile)return;
    if(!Object.entries(pdfSections).some(([section,selected])=>selected&&(manager||(section!=='cohorts'&&section!=='logistics')))){setPdfError('Select at least one PDF section.');return;}
    downloadLock.current=true;
    setPdfBusy(true);setPdfError('');setPdfReady(false);
    try{
      const [{jsPDF},{default:autoTable}]=await Promise.all([import('jspdf'),import('jspdf-autotable')]);
      const stillCurrent=()=>{
        const activeProfile=useAuthStore.getState().profile;
        return currentExport.current===exportIdentity&&!!activeProfile?.active
          &&activeProfile.key===profile.key&&activeProfile.role===profile.role;
      };
      if(!stillCurrent())return;
      const doc=new jsPDF({compress:true});
      const staffLabel=manager?(report.data.staff.find((s)=>s.agent_key===staffKey)?.name??'All staff'):profile.name;
      let y=pdfBrandedHeader(doc,'Site visits report',from+' to '+to,[staffLabel,'Generated '+new Date().toLocaleString('en-GB',{timeZone:'Africa/Accra'})],null);
      doc.setFontSize(9);
      doc.text('Date basis: scheduled visit date. Attendance is counted only when explicitly marked.',14,y);y+=6;
      doc.text('Unconfirmed is not a no-show. Staff follow-up text is not a client survey.',14,y);y+=6;
      doc.text('Approved payment after a visit is a sequence, not proof that the visit caused the sale.',14,y);y+=6;
      const appliedFilters=`Filters: site ${site||'all'}; visit source ${source||'all'}; outcome ${status}; lead ${linkFilter}; pipeline ${poolFilter}; survey ${surveyFilter}; intent ${intentSearch.trim()||'all'}; payment ${paymentFilter}.`;
      doc.setFontSize(8);doc.setTextColor(71,85,105);
      const filterLines=doc.splitTextToSize(appliedFilters,182) as string[];
      doc.text(filterLines,14,y);y+=filterLines.length*4+9;
      doc.setTextColor(0,0,0);
      if(pdfSections.summary){
      y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Scope and outcomes');
      autoTable(doc,{startY:y,margin:{left:14,right:14},body:[
        ['Site',site||'All sites'],['Source',source||'All sources'],['Outcome',status==='all'?'All outcomes':outcomeLabel(status)],
        ['Lead link',linkFilter],['Pipeline ownership',poolFilter==='all'?'All':pipelinePoolLabel(poolFilter)],['Client survey',surveyFilter],['Purchase intent contains',intentSearch.trim()||'Any answer'],
        ['Payment follow-through',paymentFilter==='all'?'All visits':paymentFilter==='later'?'Later approved payment':paymentFilter==='none'?'No visible later approved payment':'Cannot assess without attendance and lead link'],
        ['Visit records in scope',counts.records],['Attended',counts.attended],['Explicitly not attended',counts.noShow],
        ['Cancelled',counts.cancelled],['Attendance not recorded',counts.unconfirmed],['Past visits with unknown attendance',counts.pastUnconfirmed],
        ['Outcome recording coverage',percent(recordedOutcomes,activeBookings)],['Attended among recorded outcomes',percent(counts.attended,recordedOutcomes)],
        ['Staff follow-up text recorded',counts.withFeedback],['Staff pipeline bookings',poolCounts.personal],['Company Lead bookings',poolCounts.company],
        ['Unlinked to pipeline lead',poolCounts.unlinked],['Ownership unverified',poolCounts.unknown],['Rescheduled',counts.rescheduled],
        ...(manager?[['Active staff with no personal-pipeline visits',activeStaffWithoutVisits]]:[]),
      ].map(([label,value])=>[String(label),String(value)]),theme:'striped',styles:{fontSize:9,cellPadding:2},columnStyles:{0:{fontStyle:'bold'}}});
      if(compare||pdfSections.trend||pdfSections.evidence||pdfSections.actions||(manager&&pdfSections.logistics)||pdfSections.cohorts||pdfSections.register)y=nextY(doc,y);
      if(compare&&priorPeriod){
        if(y>218){doc.addPage();y=20}
        y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Previous equal-length period',`${priorPeriod.from} to ${priorPeriod.to}`);
        autoTable(doc,{startY:y,margin:{left:14,right:14},head:[['Measure','Current','Previous','Change']],body:[
          ['Visit records',counts.records,priorCounts.records,changeLabel(counts.records,priorCounts.records)],
          ['Attended',counts.attended,priorCounts.attended,changeLabel(counts.attended,priorCounts.attended)],
          ['Unconfirmed',counts.unconfirmed,priorCounts.unconfirmed,changeLabel(counts.unconfirmed,priorCounts.unconfirmed)],
          ['Linked leads',counts.linked,priorCounts.linked,changeLabel(counts.linked,priorCounts.linked)],
          ['Survey responses',cross.responded,priorCross.responded,changeLabel(cross.responded,priorCross.responded)],
          ['Attended linked visits with later approved payment',cross.linkedAttendedPaid,priorCross.linkedAttendedPaid,changeLabel(cross.linkedAttendedPaid,priorCross.linkedAttendedPaid)],
        ].map((row)=>row.map(String)),theme:'grid',styles:{fontSize:8,cellPadding:2},headStyles:{fillColor:[11,30,61]}});
        if(pdfSections.trend||pdfSections.evidence||pdfSections.actions||(manager&&pdfSections.logistics)||pdfSections.cohorts||pdfSections.register)y=nextY(doc,y);
      }
      }
      if(pdfSections.trend){
      if(y>195){doc.addPage();y=20}
      y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Visit records versus attended',trend.length>8?'Latest 8 weeks of '+trend.length:'Weekly trend');
      if(trend.length){
        const points=trend.slice(-8);
        const max=Math.max(1,...points.map((p)=>p.visits));
        const chartTop=y+3;
        const base=chartTop+25;
        const width=182/points.length;
        doc.setDrawColor(195,204,216);doc.line(14,base,196,base);
        points.forEach((p,i)=>{
          const x=14+i*width+width/2;
          const planned=21*p.visits/max;
          const attended=21*p.attended/max;
          doc.setFillColor(20,48,93);doc.rect(x-6,base-planned,5,planned,'F');
          if(attended){doc.setFillColor(185,155,55);doc.rect(x+1,base-attended,5,attended,'F')}
          doc.setFontSize(7);doc.setTextColor(71,85,105);
          doc.text(p.week.slice(5),x,base+5,{align:'center'});
        });
        doc.setFontSize(8);doc.setTextColor(20,48,93);doc.text('Visit records',14,base+12);
        doc.setTextColor(145,114,25);doc.text('Attended',41,base+12);
        y=base+25;
      } else {doc.setFontSize(9);doc.text('No visits in this period.',16,y);y+=12}
      doc.setTextColor(0,0,0);
      }
      if(pdfSections.evidence){
        if(y>190){doc.addPage();y=20}
        y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Client response, payments and cost','Exact visit/lead links only');
        autoTable(doc,{startY:y,margin:{left:14,right:14},body:[
          ['Visits with invitation sent',cross.invited],['Visits with client response',cross.responded],['Submitted feedback forms',cross.surveyResponses],
          ['Response rate among invited visits',percent(cross.responded,cross.invited)],
          ['Average overall rating',cross.averageRating===null?'—':cross.averageRating.toFixed(1)+' ('+cross.ratings+' responses)'],
          ['NPS',cross.nps===null?'—':cross.nps+' ('+cross.npsResponses+' responses)'],
          ['Attended visits with exact linked lead',cross.linkedAttended],
          ['Those followed by an approved payment',cross.linkedAttendedPaid],
          ['Later-payment rate among attended linked visits',percent(cross.linkedAttendedPaid,cross.linkedAttended)],
          ['Approved cash after attended linked visits (unique payments)','GHS '+cross.approvedCash.toLocaleString('en-GH')],
          ['Reviewed cost across attended visits',cross.costedVisits?ghs(cross.attributedCost):'Not recorded'],
          ['Attended visits without approved cost',cross.attendedWithoutCost],
        ].map(([label,value])=>[String(label),String(value)]),theme:'striped',styles:{fontSize:8,cellPadding:2},columnStyles:{0:{fontStyle:'bold'}}});
        y=nextY(doc,y);
        if(cross.intentCounts.length){
          if(y>225){doc.addPage();y=20}
          y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Purchase intent in client responses');
          autoTable(doc,{startY:y,margin:{left:14,right:14},head:[['Client answer','Responses']],body:cross.intentCounts.map(([label,count])=>[label,String(count)]),theme:'grid',styles:{fontSize:8,cellPadding:2},headStyles:{fillColor:[11,30,61]}});
          y=nextY(doc,y);
        }
        if(followThrough.length){
          if(y>205){doc.addPage();y=20}
          y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Attended client follow-through','Exact linked visits; row amounts may overlap');
          autoTable(doc,{startY:y,margin:{left:14,right:14,bottom:18},head:[['Visit / site','Staff / client','Pipeline','Client answer','Later approved receipts','Matched visit cost']],body:followThrough.map((item)=>[
            `${item.visit.visit_date}\n${item.visit.site||'Site not recorded'}`,
            `${agentName(item.visit)}\n${item.visit.name}`,
            pipelinePoolLabel(pipelinePool(item.visit)),
            `${clientSurveyStatus(item.visit.id)}${item.purchaseIntent?`\nIntent: ${item.purchaseIntent}`:''}`,
            item.laterReceipts?`${ghs(item.laterCash)}\n${item.laterReceipts} receipt(s)`:'No later receipt recorded',
            item.matchedCost===null?'Not recorded':ghs(item.matchedCost),
          ]),theme:'grid',styles:{fontSize:7,cellPadding:2,overflow:'linebreak'},headStyles:{fillColor:[11,30,61]}});
          y=nextY(doc,y);
        }
        if(y>250){doc.addPage();y=20}
        doc.setFontSize(8);doc.text('Payments are approved transactions dated on/after a confirmed attended visit.',14,y);y+=5;
        doc.text('Repeated lead payments and cost rows are counted once. Missing cost is not zero spend.',14,y);y+=5;
        doc.text('NPS uses scored client responses only; no score is inferred from staff notes.',14,y);y+=5;
        doc.text('No visible later payment does not prove the client is unpaid.',14,y);y+=12;
      }
      if(pdfSections.actions){
        if(y>225){doc.addPage();y=20}
        y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Visits needing review',`${reviewQueue.length} past visits with unresolved records`);
        if(reviewQueue.length){
          autoTable(doc,{startY:y,margin:{left:14,right:14,bottom:18},head:[['Visit date','Staff / client','Site','Next review steps']],body:reviewQueue.map(({visit,actions})=>[
            visit.visit_date,`${agentName(visit)}\n${visit.name}`,visit.site||'Not recorded',actions.join('; '),
          ]),theme:'grid',styles:{fontSize:7,cellPadding:2,overflow:'linebreak'},headStyles:{fillColor:[11,30,61]}});
          y=nextY(doc,y);
        }else{doc.setFontSize(9);doc.text('No past visits need review under these filters.',14,y);y+=12}
        if(y>252){doc.addPage();y=20}
        doc.setFontSize(8);doc.text('Review steps indicate missing records; they do not prove that a visit or payment did not occur.',14,y);y+=11;
      }
      if(pdfSections.logistics&&manager){
        if(y>180){doc.addPage();y=20}
        y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Authorization and logistics','Shared day forms on dates represented by the filtered visits');
        autoTable(doc,{startY:y,margin:{left:14,right:14},body:[
          ['Scheduled days with active visits',logistics.activeDays],['Days with an authorization form',logistics.coveredDays],
          ['Days without a dated form',logistics.missingDays],['Days with approved actual costs',logistics.approvedDays],
          ['Days with actual cost unconfirmed',logistics.unconfirmedActualDays],['Legacy finalized days without submitted actuals',logistics.legacyUnconfirmedDays],
          ['Undated legacy weekly forms — actual unknown',logistics.undatedLegacyForms],['Their old estimates — not approved costs','GHS '+logistics.undatedLegacyEstimates.toLocaleString('en-GH')],
          ['Estimated day costs','GHS '+logistics.estimated.toLocaleString('en-GH')],
          ['Actual amounts entered','GHS '+logistics.enteredActual.toLocaleString('en-GH')],
          ['Approved actual costs','GHS '+logistics.approvedActual.toLocaleString('en-GH')],
        ].map(([label,value])=>[String(label),String(value)]),theme:'striped',styles:{fontSize:8,cellPadding:2},columnStyles:{0:{fontStyle:'bold'}}});
        y=nextY(doc,y);
        if(y>215){doc.addPage();y=20}
        y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Cost categories','Estimates versus actual amounts entered');
        autoTable(doc,{startY:y,margin:{left:14,right:14},head:[['Category','Estimate (GHS)','Actual entered (GHS)','Approved actual (GHS)']],body:logistics.categories.map((row)=>[row.label,row.estimated.toLocaleString('en-GH'),row.enteredActual.toLocaleString('en-GH'),row.approvedActual.toLocaleString('en-GH')]),theme:'grid',styles:{fontSize:7,cellPadding:2},headStyles:{fillColor:[11,30,61]}});
        y=nextY(doc,y);
        if(y>250){doc.addPage();y=20}
        doc.setFontSize(8);
        const note='These are whole-day form amounts, even when a staff or site filter is selected. Approved actual requires a submitted actual and Management finalization. Undated legacy weekly forms are counted separately when their week contains a filtered visit; their estimates are not actual spending. Unconfirmed actual spending is unknown, not zero. Amounts are not per-client costs or proof of payment.';
        const lines=doc.splitTextToSize(note,180) as string[];
        doc.text(lines,14,y);y+=lines.length*5+8;
      }
      if(pdfSections.cohorts&&manager){
        if(y>225){doc.addPage();y=20}
        y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Booking ownership comparison','Filtered visit cohorts');
        autoTable(doc,{startY:y,margin:{left:14,right:14,bottom:18},head:[['Ownership','Visits','Attended','Unknown','Linked','Feedback visits','Later paid']],body:ownershipRows.map((row)=>[row.name,row.visits,row.attended,row.unknown,row.linked,row.responded,row.linkedAttendedPaid]),theme:'grid',styles:{fontSize:7,cellPadding:2},headStyles:{fillColor:[11,30,61]}});
        y=nextY(doc,y);
        if(y>220){doc.addPage();y=20}
        y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Ownership cost and receipt follow-through','All attended costs; linked receipts');
        autoTable(doc,{startY:y,margin:{left:14,right:14,bottom:18},head:[['Ownership','Linked attended','Later receipt visits','Later receipt rate','Reviewed visit cost','Later receipts']],body:ownershipRows.map((row)=>[row.name,row.linkedAttended,row.linkedAttendedPaid,percent(row.linkedAttendedPaid,row.linkedAttended),row.costedVisits?ghs(row.attributedCost)+(row.attendedWithoutCost?' (partial)':''):'Not recorded',ghs(row.approvedCash)]),theme:'grid',styles:{fontSize:6.7,cellPadding:1.7,overflow:'linebreak'},headStyles:{fillColor:[11,30,61]}});
        y=nextY(doc,y);
        const staffEconomicsNote=doc.splitTextToSize('Reviewed cost is allocated once per confirmed attended visit, including visitors without a linked lead. Later receipts can repeat across staff for one client and do not prove the visit caused the sale. Missing cost is unknown.',180) as string[];
        if(y+staffEconomicsNote.length*4>275){doc.addPage();y=20}
        doc.setFontSize(7);doc.text(staffEconomicsNote,14,y);y+=staffEconomicsNote.length*4+7;
        if(y>220){doc.addPage();y=20}
        y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Site comparison','Exact recorded site names; spelling variants stay separate');
        autoTable(doc,{startY:y,margin:{left:14,right:14,bottom:18},head:[['Site','Visits','Attended','Outcome','Linked','Survey','Later paid','Reviewed cost','Later receipts']],body:siteRows.map((row)=>[row.name,row.visits,row.attended,row.coverage,row.linked,row.responded,row.laterPaid,row.costedVisits?ghs(row.cost):'Not recorded',ghs(row.cash)]),theme:'grid',styles:{fontSize:6.3,cellPadding:1.5,overflow:'linebreak'},headStyles:{fillColor:[11,30,61]}});
        y=nextY(doc,y);
        const comparisonNote=doc.splitTextToSize('Reviewed costs use one allocation per confirmed attended visit, including unlinked visitors. Later receipts require an exact lead link and can recur across sites for the same client. Missing cost means unknown, not zero.',180) as string[];
        if(y+comparisonNote.length*4>275){doc.addPage();y=20}
        doc.setFontSize(7);
        doc.text(comparisonNote,14,y);
        y+=comparisonNote.length*4+7;
      }
      if(pdfSections.register){
      if(y>245){doc.addPage();y=20}
      y=pdfSectionTitle(doc,y,doc.internal.pageSize.getWidth(),'Visit register',filtered.length+' records');
      autoTable(doc,{startY:y,margin:{left:14,right:14,bottom:18},head:[['Visit date','Recorded by','Client','Site','Outcome','Ownership','Client survey']],body:filtered.map((v)=>[v.visit_date,agentName(v),v.name,v.site??'—',outcomeLabel(outcome(v)),pipelinePoolLabel(pipelinePool(v)),clientSurveyStatus(v.id)]),theme:'grid',styles:{fontSize:7,cellPadding:2},headStyles:{fillColor:[11,30,61]}});
      }
      pdfReportFooter(doc,'Palmstead');
      if(!stillCurrent())return;
      await doc.save('Palmstead-site-visits-'+from+'-to-'+to+'.pdf',{returnPromise:true});
      if(currentExport.current===exportIdentity)setPdfReady(true);
    }catch(cause){if(currentExport.current===exportIdentity)setPdfError(cause instanceof Error?cause.message:'Could not create the PDF.')}finally{downloadLock.current=false;setPdfBusy(false)}
  }
  return <main className="mx-auto flex w-full max-w-6xl min-w-0 flex-col gap-5 p-4 pb-12 md:p-8">
    <SiteVisitBackLink />
    <div><p className="text-sm font-medium text-primary">Site visit insights</p><h1 className="text-3xl font-semibold tracking-tight">Site visits report</h1><p className="mt-1 text-muted-foreground">Counts use the scheduled visit date. Booking recorder and client ownership are separate; use Visit ownership to change the group shown.</p></div>
    <Card><CardHeader><CardTitle>Report filters</CardTitle></CardHeader><CardContent className="flex flex-wrap items-end gap-3">
      <div className="flex w-full flex-wrap gap-2" aria-label="Date range shortcuts">
        <Button size="sm" variant="outline" onClick={()=>{setFrom(today.slice(0,7)+'-01');setTo(today)}}>This month</Button>
        <Button size="sm" variant="outline" onClick={()=>{setFrom(today.slice(0,4)+'-01-01');setTo(today)}}>Year to date</Button>
        <Button size="sm" variant="outline" onClick={()=>{setFrom('2020-01-01');setTo(today)}}>All visits</Button>
      </div>
      <label className="grid gap-1 text-sm">From<Input type="date" value={from} onChange={(e)=>setFrom(e.target.value)}/></label>
      <label className="grid gap-1 text-sm">To<Input type="date" value={to} onChange={(e)=>setTo(e.target.value)}/></label>
      {manager&&<label className="grid gap-1 text-sm">Staff<select className="h-9 min-w-40 rounded-md border bg-background px-3" value={staffKey} onChange={(e)=>setStaffKey(e.target.value)}><option value="">All staff</option>{report.data?.staff.map((s)=><option key={s.agent_key} value={s.agent_key}>{s.name}{s.active?'':' (former)'}</option>)}</select></label>}
      <label className="grid gap-1 text-sm">Site<select className="h-9 min-w-36 max-w-56 rounded-md border bg-background px-3" value={site} onChange={(e)=>setSite(e.target.value)}><option value="">All sites</option>{sites.map((v)=><option key={v}>{v}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Visit source<select className="h-9 min-w-36 max-w-56 rounded-md border bg-background px-3" value={source} onChange={(e)=>setSource(e.target.value)}><option value="">All sources</option>{sources.map((v)=><option key={v}>{v}</option>)}</select></label>
      <label className="grid gap-1 text-sm">Outcome<select className="h-9 min-w-40 rounded-md border bg-background px-3" value={status} onChange={(e)=>setStatus(e.target.value as Outcome)}><option value="all">All outcomes</option><option value="attended">Attended</option><option value="not-attended">Did not attend</option><option value="pending">Unconfirmed</option><option value="cancelled">Cancelled</option></select></label>
      <label className="grid gap-1 text-sm">Pipeline link<select className="h-9 min-w-40 rounded-md border bg-background px-3" value={linkFilter} onChange={(e)=>setLinkFilter(e.target.value as typeof linkFilter)}><option value="all">All visits</option><option value="linked">Linked lead</option><option value="unlinked">Unlinked visit</option></select></label>
      <label className="grid gap-1 text-sm">Visit ownership<select className="h-9 min-w-44 rounded-md border bg-background px-3" value={poolFilter} onChange={(e)=>setPoolFilter(e.target.value as typeof poolFilter)}><option value="all">All booking ownership groups</option><option value="personal">{manager?"Staff pipeline":"My pipeline"}</option><option value="company">Company Leads</option><option value="unlinked">Unlinked</option><option value="unknown">Ownership unverified</option></select></label>
      <label className="grid gap-1 text-sm">Client survey<select className="h-9 min-w-40 rounded-md border bg-background px-3" value={surveyFilter} onChange={(e)=>setSurveyFilter(e.target.value as typeof surveyFilter)}><option value="all">All surveys</option><option value="invited">Invitation sent</option><option value="submitted">Response submitted</option><option value="missing">No response</option></select></label>
      <label className="grid gap-1 text-sm">Purchase intent contains<Input className="min-w-40 max-w-56" value={intentSearch} onChange={(e)=>setIntentSearch(e.target.value)} placeholder="e.g. ready"/></label>
      <label className="grid gap-1 text-sm">Payment follow-through<select className="h-9 min-w-44 max-w-64 rounded-md border bg-background px-3" value={paymentFilter} onChange={(e)=>setPaymentFilter(e.target.value as typeof paymentFilter)}><option value="all">All visits</option><option value="later">Later approved payment</option><option value="none">No visible later approved payment</option><option value="unassessable">Attendance or lead link missing</option></select></label>
      <label className="flex items-center gap-2 rounded-md border px-3 py-2 text-sm"><input type="checkbox" checked={compare} onChange={(e)=>setCompare(e.target.checked)}/>Compare previous equal-length period</label>
      <Button size="sm" variant="outline" onClick={()=>{setFrom(today.slice(0,7)+'-01');setTo(today);setStaffKey('');setSite('');setSource('');setStatus('all');setLinkFilter('all');setPoolFilter(null);setSurveyFilter('all');setIntentSearch('');setPaymentFilter('all');setCompare(false)}}>Reset filters</Button>
      <fieldset className="flex w-full flex-wrap gap-3 text-sm"><legend className="mb-1 font-medium">PDF sections</legend>{([['summary','Summary and comparison'],['trend','Weekly trend'],['evidence','Survey, payment and cost'],['actions','Visits needing review'],['logistics','Authorization and logistics'],['cohorts','Staff and site comparison'],['register','Visit register']] as const).filter(([key])=>manager||(key!=='cohorts'&&key!=='logistics')).map(([key,label])=><label key={key} className="flex items-center gap-2"><input type="checkbox" checked={pdfSections[key]} onChange={(e)=>setPdfSections((current)=>({...current,[key]:e.target.checked}))}/>{label}</label>)}</fieldset>
      <Button onClick={download} disabled={!reportReady||!comparisonReady||pdfBusy} className="h-auto min-h-10 max-w-full whitespace-normal py-2 motion-reduce:transition-none">
        {pdfBusy?<LoaderCircle aria-hidden className="size-4 motion-safe:animate-spin"/>:<Download aria-hidden className="size-4"/>}
        {pdfBusy?'Preparing PDF…':'Download selected PDF sections'}
      </Button>
      <div role="status" className="w-full text-sm text-muted-foreground">
        {pdfBusy?'Preparing your report.':pdfReady?<span className="inline-flex items-center gap-2"><Check aria-hidden className="size-4 motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95 motion-safe:duration-150"/>PDF ready. Your browser was asked to download it.</span>:null}
      </div>
    </CardContent></Card>
    {!valid&&<p role="alert" className="text-destructive">Choose a valid date range.</p>}
    {report.isLoading&&<p role="status">Loading site visits and report evidence…</p>}
    {report.isFetching&&report.data&&<p role="status">Refreshing the report. Downloads are paused until it is verified.</p>}
    {report.error&&<div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-destructive">Could not verify the report. {report.error.message}</p><Button variant="outline" onClick={()=>void report.refetch()}>Retry report</Button></div>}
    {compare&&priorReport.isFetching&&<p role="status">Loading comparison period…</p>}
    {compare&&priorReport.error&&<div className="flex flex-wrap items-center gap-2"><p role="alert" className="text-destructive">Could not verify comparison. {priorReport.error.message}</p><Button variant="outline" onClick={()=>void priorReport.refetch()}>Retry comparison</Button></div>}
    {pdfError&&<p role="alert" className="text-destructive">{pdfError}</p>}
    {activeKey&&report.isSuccess&&report.data&&valid&&<>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
        ['Visit records',counts.records],['Attended',counts.attended],['Attendance unknown',counts.unconfirmed],
        ['Past visits still unconfirmed',counts.pastUnconfirmed],['Did not attend',counts.noShow],['Cancelled',counts.cancelled],
        ['Outcome recording coverage',percent(recordedOutcomes,activeBookings)],['Attended among recorded outcomes',percent(counts.attended,recordedOutcomes)],
        ['Staff follow-up text',counts.withFeedback],['Staff pipeline visits',poolCounts.personal],['Company Leads visits',poolCounts.company],['Unlinked visits',poolCounts.unlinked],['Ownership unverified',poolCounts.unknown],['Rescheduled',counts.rescheduled],
        ...(manager?[['Active staff with no personal-pipeline visits',activeStaffWithoutVisits]]:[]),
      ].map(([label,value])=><Card key={label}><CardContent className="pt-5"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold">{value}</p></CardContent></Card>)}</div>
      <Card><CardHeader><CardTitle>Client response and commercial follow-through</CardTitle></CardHeader><CardContent>
        <p className="mb-4 text-sm text-muted-foreground">Surveys join by visit invitation. Later payments require an exact pipeline lead; reviewed costs are split across all confirmed attended visitors, including unlinked visitors.</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{([
          ['Visits with invitation sent',cross.invited],['Visits with client response',cross.responded],['Submitted feedback forms',cross.surveyResponses],['Response rate by visit',percent(cross.responded,cross.invited)],
          ['Average overall rating',cross.averageRating===null?'—':cross.averageRating.toFixed(1)+' / 5'],
          ['NPS',cross.nps===null?'—':cross.nps+' ('+cross.npsResponses+' scored)'],
          ['Attended and lead-linked',cross.linkedAttended],['With later approved payment',cross.linkedAttendedPaid],
          ['Later-payment rate',percent(cross.linkedAttendedPaid,cross.linkedAttended)],
          ['Approved cash after visit','GHS '+cross.approvedCash.toLocaleString('en-GH')],
          ['Reviewed attended visit cost',cross.costedVisits?ghs(cross.attributedCost):'Not recorded'],
          ['Attended visits missing approved cost',cross.attendedWithoutCost],
        ] as const).map(([label,value])=><div key={label} className="min-w-0 rounded-lg border bg-background p-3"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-1 break-words text-xl font-semibold">{value}</p></div>)}</div>
        {!!cross.intentCounts.length&&<div className="mt-5"><h3 className="text-sm font-semibold">Purchase intent from client answers</h3><div className="mt-2 grid gap-2">{cross.intentCounts.map(([label,count])=><div key={label} className="flex min-w-0 items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm"><span className="min-w-0 break-words">{label}</span><strong>{count}</strong></div>)}</div></div>}
        <p className="mt-4 text-xs text-muted-foreground">A later approved payment is not proof that the visit caused the sale. Payments are counted once per report cohort; approved costs are counted once per attended visit. Missing cost means unknown cost, not free service.</p>
        <div className="mt-5"><h3 className="text-sm font-semibold">Attended client follow-through</h3><p className="mt-1 text-xs text-muted-foreground">Only confirmed visits with an exact pipeline lead link. Later receipts can appear beside more than one visit for the same client; each matched visit cost belongs to that visit only.</p>
          <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead><tr className="border-b">{['Visit / site','Staff / client','Pipeline','Client answer','Later approved receipts','Matched visit cost'].map((label)=><th key={label} className="py-2 pr-3">{label}</th>)}</tr></thead><tbody>{followThrough.map((item)=><tr key={item.visit.id} className="border-b last:border-0"><td className="py-2 pr-3">{item.visit.visit_date}<br/>{item.visit.site||'Site not recorded'}</td><td className="py-2 pr-3">{agentName(item.visit)}<br/><SiteVisitRouteLink prefetch={false} className="font-medium text-primary hover:underline" href={`/dashboard/site-visits/${item.visit.id}`}>{item.visit.name}</SiteVisitRouteLink></td><td className="py-2 pr-3">{pipelinePoolLabel(pipelinePool(item.visit))}</td><td className="py-2 pr-3">{clientSurveyStatus(item.visit.id)}{item.purchaseIntent&&<><br/>Intent: {item.purchaseIntent}</>}</td><td className="py-2 pr-3">{item.laterReceipts?ghs(item.laterCash):'No later receipt recorded'}{item.laterReceipts>0&&<><br/>{item.laterReceipts} receipt(s)</>}</td><td className="py-2 pr-3">{item.matchedCost===null?'Not recorded':ghs(item.matchedCost)}</td></tr>)}</tbody></table>{!followThrough.length&&<p className="py-3 text-sm text-muted-foreground">No confirmed, lead-linked visits match these filters.</p>}</div>
        </div>
      </CardContent></Card>
      {manager&&<Card><CardHeader><CardTitle>Authorization and logistics</CardTitle></CardHeader><CardContent>
        <p className="mb-4 text-sm text-muted-foreground">Day-level authorization forms for dates represented by these filtered visits. A day budget may cover other staff and sites too.</p>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{([
          ['Scheduled days with active visits',logistics.activeDays],['Days with a dated authorization form',logistics.coveredDays],
          ['Days missing a dated form',logistics.missingDays],['Days with approved actual costs',logistics.approvedDays],
          ['Days with actual cost unconfirmed',logistics.unconfirmedActualDays],['Legacy finalized days without submitted actuals',logistics.legacyUnconfirmedDays],
          ['Undated legacy weekly forms — actual unknown',logistics.undatedLegacyForms],['Their old estimates — not approved costs',ghs(logistics.undatedLegacyEstimates)],['Estimated day costs',ghs(logistics.estimated)],
          ['Actual amounts entered',ghs(logistics.enteredActual)],['Approved actual costs',ghs(logistics.approvedActual)],
        ] as const).map(([label,value])=><div key={label} className="min-w-0 rounded-lg border bg-background p-3"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-1 break-words text-xl font-semibold">{value}</p></div>)}</div>
        <div className="mt-5 overflow-x-auto"><table className="w-full min-w-[620px] text-left text-sm"><thead><tr className="border-b"><th className="py-2 pr-3">Cost category</th><th>Estimate</th><th>Actual entered</th><th>Approved actual</th></tr></thead><tbody>{logistics.categories.map((row)=><tr key={row.label} className="border-b last:border-0"><td className="py-2 pr-3 font-medium">{row.label}</td><td>{ghs(row.estimated)}</td><td>{ghs(row.enteredActual)}</td><td>{ghs(row.approvedActual)}</td></tr>)}</tbody></table></div>
        <p className="mt-4 text-xs text-muted-foreground">Approved actuals require submitted spending and Management finalization. Unconfirmed days have unknown actual cost, not GHS 0. Entered actuals are form entries, not proof of payment. These whole-day amounts are not attributed to an individual staff member or client. Undated legacy forms are shown separately when their week contains a filtered visit; their estimates do not enter approved actual or client cost totals.</p>
      </CardContent></Card>}
      <Card><CardHeader><CardTitle>Visits needing review</CardTitle></CardHeader><CardContent>
        <p className="mb-3 text-sm text-muted-foreground">Past visits with attendance, lead links, client feedback or reviewed cost evidence to check. Open a visit to review its record.</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead><tr className="border-b"><th className="py-2 pr-3">Visit date</th><th className="py-2 pr-3">Client</th><th className="py-2 pr-3">Site</th><th className="py-2 pr-3">Review steps</th></tr></thead><tbody>{reviewQueue.map(({visit,actions})=><tr key={visit.id} className="border-b last:border-0"><td className="py-2 pr-3">{visit.visit_date}</td><td className="py-2 pr-3"><SiteVisitRouteLink prefetch={false} className="font-medium text-primary hover:underline" href={`/dashboard/site-visits/${visit.id}`}>{visit.name}</SiteVisitRouteLink><br/><span className="text-muted-foreground">{agentName(visit)}</span></td><td className="py-2 pr-3">{visit.site||'Not recorded'}</td><td className="py-2 pr-3">{actions.join(' · ')}{actions.includes('Link pipeline lead')&&<><br/><SiteVisitRouteLink prefetch={false} className="font-medium text-primary underline-offset-4 hover:underline" href={`/dashboard/site-visits/${visit.id}#pipeline-lead`}>Review lead ownership →</SiteVisitRouteLink></>}</td></tr>)}</tbody></table>{!reviewQueue.length&&<p className="py-3 text-sm text-muted-foreground">No past visits need review under these filters.</p>}</div>
      </CardContent></Card>
      {compare&&comparisonReady&&priorReport.data&&priorPeriod&&<Card><CardHeader><CardTitle>Compared with {priorPeriod.from} to {priorPeriod.to}</CardTitle></CardHeader><CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{([['Visit records',counts.records,priorCounts.records],['Attended',counts.attended,priorCounts.attended],['Unconfirmed',counts.unconfirmed,priorCounts.unconfirmed],['Linked leads',counts.linked,priorCounts.linked]] as const).map(([label,current,previous])=><div key={label} className="rounded-lg border p-3"><p className="text-sm text-muted-foreground">{label}</p><p className="text-xl font-semibold">{current} <span className="text-sm font-normal text-muted-foreground">vs {previous}</span></p><p className="text-xs text-muted-foreground">{changeLabel(current,previous)}</p></div>)}</CardContent></Card>}
      {manager&&<Card><CardHeader><CardTitle>Booking ownership comparison</CardTitle></CardHeader><CardContent><div className="overflow-x-auto"><table aria-label="Visit ownership comparison" className="w-full min-w-[760px] text-left text-sm"><thead><tr className="border-b">{['Ownership','Visits','Attended','Unknown','Linked','Visits with feedback','Later paid'].map((label)=><th key={label} className="py-2 pr-3">{label}</th>)}</tr></thead><tbody>{ownershipRows.map((row)=><tr key={row.key} className="border-b last:border-0"><td className="py-2 pr-3 font-medium">{row.name}</td><td>{row.visits}</td><td>{row.attended}</td><td>{row.unknown}</td><td>{row.linked}</td><td>{row.responded}</td><td>{row.linkedAttendedPaid}</td></tr>)}</tbody></table>{!ownershipRows.length&&<p className="py-4 text-sm text-muted-foreground">No visits match these ownership filters.</p>}</div></CardContent></Card>}
      {manager&&<Card><CardHeader><CardTitle>Cost and receipts by ownership</CardTitle></CardHeader><CardContent>
        <p className="mb-3 text-sm text-muted-foreground">Later receipt rates use attended visits with exact pipeline lead links. Reviewed costs include every attended visitor, including those without a lead link. Missing approved cost is unknown.</p>
        <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm"><thead><tr className="border-b">{['Ownership','Linked attended','Later receipt visits','Later receipt rate','Reviewed visit cost','Later receipts'].map((label)=><th key={label} className="py-2 pr-3">{label}</th>)}</tr></thead><tbody>{ownershipRows.map((row)=><tr key={row.key} className="border-b last:border-0"><td className="py-2 pr-3 font-medium">{row.name}</td><td>{row.linkedAttended}</td><td>{row.linkedAttendedPaid}</td><td>{percent(row.linkedAttendedPaid,row.linkedAttended)}</td><td>{row.costedVisits?ghs(row.attributedCost)+(row.attendedWithoutCost?' (partial)':''):'Not recorded'}</td><td>{ghs(row.approvedCash)}</td></tr>)}</tbody></table>{!ownershipRows.length&&<p className="py-4 text-sm text-muted-foreground">No visits match these ownership filters.</p>}</div>
        <p className="mt-3 text-xs text-muted-foreground">Approved costs are grouped once by visit ownership. Company Lead and unassigned costs are not charged to staff. Receipt totals can overlap across groups; do not add those together.</p>
      </CardContent></Card>}
      {manager&&<Card><CardHeader><CardTitle>Site comparison</CardTitle></CardHeader><CardContent><p className="mb-3 text-sm text-muted-foreground">All figures use the current report filters. Recorded site names remain separate when spelled differently. Later paid counts only attended visits with an exact lead and a later approved receipt. Reviewed costs are assigned once to each attended visit, including unlinked visitors. Later receipts can repeat across sites for the same client. Missing cost is unknown.</p>{siteRows.length>0&&<div className="h-56 w-full"><ResponsiveContainer width="100%" height={224} minWidth={0}><BarChart layout="vertical" data={siteRows.slice(0,6)} margin={{left:6,right:8}}><CartesianGrid strokeDasharray="3 3" horizontal={false}/><XAxis type="number" allowDecimals={false}/><YAxis type="category" dataKey="name" width={118} tick={{fontSize:10}} tickFormatter={(label:string)=>label.length>17?label.slice(0,16)+'…':label}/><Tooltip/><Bar dataKey="visits" fill="#14305d" name="Visit records" radius={[0,4,4,0]}/><Bar dataKey="attended" fill="#b99b37" name="Attended" radius={[0,4,4,0]}/></BarChart></ResponsiveContainer></div>}<div className="mt-4 overflow-x-auto"><table className="w-full min-w-[1120px] text-left text-sm"><thead><tr className="border-b">{['Site','Visits','Attended','Outcome coverage','Linked','Survey visits','Later paid','Reviewed cost','Later receipts'].map((label)=><th key={label} className="py-2 pr-3">{label}</th>)}</tr></thead><tbody>{siteRows.map((row)=><tr key={row.name} className="border-b last:border-0"><td className="py-2 pr-3 font-medium">{row.name}</td><td>{row.visits}</td><td>{row.attended}</td><td>{row.coverage}</td><td>{row.linked}</td><td>{row.responded}</td><td>{row.laterPaid}</td><td>{row.costedVisits?ghs(row.cost):'Not recorded'}</td><td>{ghs(row.cash)}</td></tr>)}</tbody></table>{!siteRows.length&&<p className="py-4 text-sm text-muted-foreground">No sites match these filters.</p>}</div></CardContent></Card>}
      <Card><CardHeader><CardTitle>Visits by scheduled week</CardTitle></CardHeader><CardContent>{trend.length?<div className="h-56 w-full"><ResponsiveContainer width="100%" height={224} minWidth={0}><BarChart data={trend}><CartesianGrid strokeDasharray="3 3" vertical={false}/><XAxis dataKey="week" tick={{fontSize:11}}/><YAxis allowDecimals={false}/><Tooltip/><Bar dataKey="visits" fill="#14305d" name="Visit records" radius={[4,4,0,0]}/><Bar dataKey="attended" fill="#b99b37" name="Attended" radius={[4,4,0,0]}/></BarChart></ResponsiveContainer></div>:<p className="text-sm text-muted-foreground">No visits in this period.</p>}</CardContent></Card>
      <Card><CardHeader><CardTitle>Visit register</CardTitle></CardHeader><CardContent>
        {filtered.length>50&&<nav aria-label="Visit register pages" className="mb-3 flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={()=>setRegisterPage(shownRegisterPage-1)} disabled={shownRegisterPage===0}>Previous</Button>
          <Button variant="outline" onClick={()=>setRegisterPage(shownRegisterPage+1)} disabled={shownRegisterPage===registerLastPage}>Next</Button>
          <p role="status" className="text-sm text-muted-foreground">{shownRegisterPage*50+1}–{Math.min(filtered.length,(shownRegisterPage+1)*50)} of {filtered.length} visits. The PDF includes all matching visits.</p>
        </nav>}
        <div className="overflow-x-auto"><table aria-label="Visit register" className="w-full min-w-[760px] text-left text-sm"><thead><tr className="border-b">{['Date','Recorded by','Client','Site','Outcome','Ownership','Client survey'].map((h)=><th key={h} className="py-2 pr-3">{h}</th>)}</tr></thead><tbody>{registerRows.map((v)=><tr key={v.id} className="border-b last:border-0"><td className="py-2 pr-3">{v.visit_date}</td><td className="py-2 pr-3">{agentName(v)}</td><td className="py-2 pr-3">{v.deleted_at?v.name:<SiteVisitRouteLink prefetch={false} className="font-medium text-primary underline-offset-4 hover:underline" href={`/dashboard/site-visits/${v.id}`}>{v.name}</SiteVisitRouteLink>}</td><td className="py-2 pr-3">{v.site||'—'}</td><td className="py-2 pr-3">{outcomeLabel(outcome(v))}</td><td className="py-2 pr-3">{pipelinePoolLabel(pipelinePool(v))}</td><td className="py-2 pr-3">{clientSurveyStatus(v.id)}</td></tr>)}</tbody></table>{!filtered.length&&<p className="py-4 text-sm text-muted-foreground">No visits match these filters.</p>}</div></CardContent></Card>
      <p className="text-xs text-muted-foreground">Outcome recording coverage = attended or explicitly not attended ÷ non-cancelled records. Attendance unknown is not a no-show. Staff follow-up text is not a client survey. Payment follow-through is assessable only for confirmed attended visits with an exact lead link; no visible payment does not establish that the client has not paid. A linked lead does not establish a sale.</p>
    </>}
  </main>;
}
