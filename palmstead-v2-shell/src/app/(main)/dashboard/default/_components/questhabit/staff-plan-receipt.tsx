"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { requireSupabase } from "@/lib/supabase.client";

import { confirmedPlanStreakKey } from "./confirmed-plan-streak";

import { blockerLabels, messages, readStaffPlanReceiptPreview, staffPlanReceiptKey } from "./staff-plan-preview";

export function StaffPlanReceipt({staffKey,day}:{staffKey:string;day:string}){
  const queryClient=useQueryClient();
  const refreshStreak=()=>queryClient.invalidateQueries({queryKey:confirmedPlanStreakKey(staffKey,day),exact:true});
  const [open,setOpen]=useState(false);
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState("");
  const inFlight=useRef(false);
  const query=useQuery({
    queryKey:staffPlanReceiptKey(staffKey,day),
    enabled:open,
    staleTime:0,
    retry:false,
    queryFn:({signal})=>readStaffPlanReceiptPreview(day,signal)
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
    <DialogTrigger asChild><Button size="sm">Review and submit plan</Button></DialogTrigger>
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
