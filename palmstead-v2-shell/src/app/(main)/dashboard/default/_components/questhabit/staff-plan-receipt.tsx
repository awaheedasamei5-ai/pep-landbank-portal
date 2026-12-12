"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { requireSupabase } from "@/lib/supabase.client";

import { confirmedPlanStreakKey } from "./confirmed-plan-streak";

const messages = {
  no_tasks: "There are no tasks to submit. Add your tasks in Operations Tracker.",
  not_required: "A plan isn’t required for this day.",
  calendar_review: "The calendar is under review. No plan has been marked missed.",
  cutoff_unavailable: "The plan cutoff could not be verified.",
  after_cutoff: "Today’s submission window has closed.",
  invalid_slots: "Every task needs a start and end time within 8 a.m.–5 p.m.",
  overlap: "Some tasks overlap. Adjust their times before submitting.",
  too_many_tasks: "This list is too large to submit as one plan. Nothing was saved.",
} as const;
const blockerLabels = {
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

export function StaffPlanReceipt({staffKey,day}:{staffKey:string;day:string}){
  const queryClient=useQueryClient();
  const refreshStreak=()=>queryClient.invalidateQueries({queryKey:confirmedPlanStreakKey(staffKey,day),exact:true});
  const [open,setOpen]=useState(false);
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState("");
  const inFlight=useRef(false);
  const query=useQuery({
    queryKey:["home-staff-plan-receipt",staffKey,day],
    enabled:open,
    staleTime:0,
    retry:false,
    queryFn:async({signal})=>{
      const {data,error}=await requireSupabase().rpc("preview_staff_plan_receipt").abortSignal(signal);
      if(error)throw error;
      const current=parse(data);
      if(current.day!==day)throw Error("The Ghana workday changed");
      return current;
    }
  });
  const view=query.isSuccess&&!query.isPaused?query.data:undefined;
  async function save(){
    if(inFlight.current||!view||view.status!=="ready"||!view.revision)return;
    inFlight.current=true; setSaving(true);setNotice("");
    try {
      const {data,error}=await requireSupabase().rpc("submit_staff_plan_receipt",{p_day:view.day,p_revision:view.revision});
      if(error||typeof data?.status!=="string")throw Error("Could not confirm submission");
      const result=await query.refetch();
      if(data.status==="submitted"||result.data?.status==="submitted")void refreshStreak();
      if(data.status==="plan_changed")setNotice("Your list changed. Review the updated tasks and submit again.");
      else if(data.status==="submitted"&&result.data?.status!=="submitted")setNotice("Submission saved, but the receipt couldn’t be refreshed. Retry to check it.");
      else if(data.status!=="submitted")setNotice("No new plan was saved. Check the latest status.");
    }catch{
      setNotice("The save wasn’t confirmed. Checking for an existing receipt before you try again.");
      const result=await query.refetch();
      if(result.data?.status==="submitted")void refreshStreak();
    }finally{inFlight.current=false;setSaving(false);}
  }
  return <Dialog open={open} onOpenChange={next=>{if(!next&&inFlight.current)return;setNotice("");setOpen(next);}}>
    <DialogTrigger asChild><Button size="sm" variant="outline">Review and submit plan</Button></DialogTrigger>
    <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
      <DialogTitle>Today’s work plan</DialogTitle>
      <DialogDescription>Save a copy of today’s Operations task times. It adds to your confirmed plan record without changing tasks or awarding completion points.</DialogDescription>
      {notice&&<p role="status" className="text-muted-foreground">{notice}</p>}
      {query.isFetching?<p role="status">Checking today’s plan…</p>:query.isError||query.isPaused
        ? <div role="alert">Couldn’t verify the plan. <Button size="sm" variant="ghost" onClick={()=>void query.refetch()}>Retry</Button></div>
        : view?.status==="ready" ? <>
          <ul className="space-y-2" aria-label="Tasks in your work plan">
            {view.tasks?.map(t=><li key={t.id} className="min-w-0 rounded-md border p-2">
              <span className="block break-words font-medium">{t.title}</span>
              <span className="text-muted-foreground">{t.start_at.slice(0,5)}–{t.end_at.slice(0,5)} Ghana time · {t.state==="done"?"Done":"Open"}</span>
            </li>)}
          </ul>
          <Button disabled={saving} onClick={()=>void save()}>{saving?"Saving…":"Submit this plan"}</Button>
        </> : view?.status==="submitted" ? <p role="status">
          Plan submitted: {view.task_count} {view.task_count===1?"task":"tasks"} at {new Date(view.submitted_at!).toLocaleTimeString("en-GH",{
            timeZone:"Africa/Accra",hour:"numeric",minute:"2-digit",
          })} Ghana time.
        </p> : view ? <>
          <p>{messages[view.status]}</p>
          {!!view.blockers?.length && <>
            <ul className="space-y-2" aria-label="Tasks to fix before submitting">
              {view.blockers.map(task => <li key={task.id} className="min-w-0 rounded-md border p-3">
                <p className="break-words font-medium">{task.title}</p>
                <p className="text-sm text-muted-foreground">{blockerLabels[task.reason]}</p>
                <Link className="text-sm underline" prefetch={false}
                  aria-label={`Open task: ${task.title}`}
                  href={`/dashboard/operations?view=schedule&todo=${task.id}&date=${view.day}`}>Open task</Link>
              </li>)}
            </ul>
            <p className="text-sm text-muted-foreground">If a task is read-only, ask Management to adjust its times.</p>
          </>}
        </> : null}
      <Link className="underline" prefetch={false} href="/dashboard/operations?view=schedule">Open My Schedule</Link>
    </DialogContent>
  </Dialog>;
}
