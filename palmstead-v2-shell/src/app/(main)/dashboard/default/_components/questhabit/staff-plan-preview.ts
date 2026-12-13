import { requireSupabase } from "@/lib/supabase.client";

export const messages = {
  no_tasks: "There are no tasks to submit. Add your tasks in Operations Tracker.",
  not_required: "A plan isn’t required for this day.",
  calendar_review: "The calendar is under review. No plan has been marked missed.",
  cutoff_unavailable: "The plan cutoff could not be verified.",
  after_cutoff: "Today’s submission window has closed.",
  invalid_slots: "Every task needs a start and end time within 8 a.m.–5 p.m.",
  overlap: "Some tasks overlap. Adjust their times before submitting.",
  too_many_tasks: "This list is too large to submit as one plan. Nothing was saved.",
} as const;
export const blockerLabels = {
  missing_times: "Add a start and end time.",
  missing_start: "Add a start time.",
  missing_end: "Add an end time.",
  invalid_order: "Set the end time after the start time.",
  outside_hours: "Schedule this task between 8 a.m. and 5 p.m. Ghana time.",
  overlap: "This task overlaps with another task.",
} as const;
type Blocker = {id:string; title:string; reason:keyof typeof blockerLabels};
type Slot = {id:string; title:string; start_at:string; end_at:string; state:"open"|"done"};
type Preview = {day:string;status:"ready"|"submitted"|keyof typeof messages;tasks?:Slot[]; blockers?:Blocker[]; revision?:string; submitted_at?:string; task_count?:number};
function parse(value:unknown):Preview {
  if(!value||typeof value!=="object")throw Error("Could not verify plan");
  const v=value as Preview;
  const time=(x:unknown)=>typeof x==="string"&&/^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(x);
  if(typeof v.day!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(v.day))throw Error("Could not verify plan date");
  if(v.status==="ready"){
    if(typeof v.revision!=="string"||! /^[a-f0-9]{32}$/.test(v.revision)||!Array.isArray(v.tasks)||!v.tasks.length||v.tasks.length>50||
      v.tasks.some(t=>!t||typeof t.id!=="string"||typeof t.title!=="string"||!["open","done"].includes(t.state)||!time(t.start_at)||!time(t.end_at)))throw Error("Could not verify tasks");
  }else if(v.status==="submitted"){
    if(!Number.isFinite(Date.parse(v.submitted_at??""))||!Number.isInteger(v.task_count)||(v.task_count??0)<1||(v.task_count??0)>50)throw Error("Could not verify receipt");
  }else if(!Object.hasOwn(messages,v.status))throw Error("Unrecognized plan status");
  if (v.blockers !== undefined && (
    (v.status !== "invalid_slots" && v.status !== "overlap") ||
    !Array.isArray(v.blockers) || v.blockers.length > 50 ||
    v.blockers.some(t => !t || typeof t.id !== "string" ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(t.id) ||
      typeof t.title !== "string" || !Object.hasOwn(blockerLabels,t.reason))
  )) throw Error("Could not verify tasks that need changes");
  return v;
}

export const staffPlanReceiptKey=(staffKey:string,day:string)=>["home-staff-plan-receipt",staffKey,day] as const;
export async function readStaffPlanReceiptPreview(day:string,signal:AbortSignal) {
  const {data,error}=await requireSupabase().rpc("preview_staff_plan_receipt").abortSignal(signal);
  if(error)throw error;
  const current=parse(data);
  if(current.day!==day)throw Error("The Ghana workday changed");
  return current;
}

