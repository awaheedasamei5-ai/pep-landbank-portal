import type { SupabaseClient } from "@supabase/supabase-js";
import { homeGhanaDay, previousHomeDateScope, sumHomeDateScope, type HomeDateScope } from "./reference-period";

type Viewer={active:boolean; role:"agent"|"manager"; staffKey:string};
const validViewer=(viewer:Viewer)=>viewer.active===true&&Boolean(viewer.staffKey?.trim())&&viewer.staffKey!=="company"&&["agent","manager"].includes(viewer.role);
const verifyViewer=(viewer:Viewer)=>{if(!validViewer(viewer)) throw new Error("Home reporting is not available for this viewer.");};
const followingDay=(day:string)=>new Date(Date.parse(day+"T00:00:00.000Z")+86_400_000).toISOString().slice(0,10);

export function visionMonthWindows(now:Date){
  const day=homeGhanaDay(now);
  const current={from:day.slice(0,7)+"-01",to:day};
  const previous=previousHomeDateScope(current,day);
  if(!previous)throw new Error("A comparable month could not be determined.");
  return {current,previous};
}

export function visionCountChange(current:number,previous:number) {
  if (![current,previous].every(x=>Number.isSafeInteger(x)&&x>=0)) throw new Error("Lead comparison could not be verified.");
  return previous===0
    ? { delta:current, percent:null }
    : { delta:current-previous, percent:100*(current-previous)/previous };
}

// Counts records created in the currently visible pipeline, not first-time
// prospects or a claimed creator. Transferred/imported rows can qualify.
export async function readVisionLeadPeriod(client:SupabaseClient,viewer:Viewer,period:HomeDateScope,signal:AbortSignal) {
  verifyViewer(viewer);
  const query=client.from("leads").select("id",{head:true,count:"exact"}).is("deleted_at",null)
    .gte("created_at",period.from+"T00:00:00.000Z").lt("created_at",followingDay(period.to)+"T00:00:00.000Z");
  if(viewer.role!=="manager") query.eq("agent_key",viewer.staffKey);
  const {count,error}=await query.abortSignal(signal);
  if(error||typeof count!=="number"||!Number.isSafeInteger(count)||count<0)throw new Error("Lead count could not be verified.");
  return count;
}

// "Payments received" is all approved non-void methods, not cash-only.
// Attribution is the payment's own agent field, not the lead's present owner.
export async function readVisionReceived(client:SupabaseClient,viewer:Viewer,period:HomeDateScope,signal:AbortSignal) {
  verifyViewer(viewer);
  const query=client.from("payments").select("payment_date,amount",{count:"exact"})
    .eq("status","approved").is("voided_at",null)
    .gte("payment_date",period.from).lte("payment_date",period.to);
  if(viewer.role!=="manager") query.eq("agent_key",viewer.staffKey);
  const {data,count,error}=await query.abortSignal(signal);
  if(error||!Array.isArray(data)||data.length!==count)throw new Error("Payments received could not be verified.");
  return sumHomeDateScope(period,data).total;
}
