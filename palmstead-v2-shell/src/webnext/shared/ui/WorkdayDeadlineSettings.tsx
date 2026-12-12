"use client";
import { useEffect, useRef, useState } from "react";
import { requireSupabase } from "@/lib/supabase.client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Deadline = {current:string;next:string;revision:string;next_day:string;report:string|null};
const hhmm=(t:unknown):t is string=>typeof t==="string"&&/^([01]\d|2[0-3]):[0-5]\d$/.test(t);
export function WorkdayDeadlineSettings(){
  const [policy,setPolicy]=useState<Deadline|null>(null);
  const [draft,setDraft]=useState("");
  const [status,setStatus]=useState("");
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState(false);
  const [version,reload]=useState(0);
  const saving=useRef(false);
  useEffect(()=>{
    const c=new AbortController();
    void (async()=>{
      try{
        const {data,error}=await requireSupabase().rpc("read_workday_deadline_settings").abortSignal(c.signal);
        if(error||!data||!hhmm(data.current)||!hhmm(data.next)||typeof data.revision!=="string"
          ||!/^\d{1,19}$/.test(data.revision)||!/^\d{4}-\d{2}-\d{2}$/.test(data.next_day)
          ||(data.report!==null&&!hhmm(data.report)))throw Error("Unverified settings");
        if(!c.signal.aborted){setPolicy(data);setDraft(data.next);}
      }catch{
        if(!c.signal.aborted){setPolicy(null);setStatus("Could not verify the saved deadline.");}
      }finally{if(!c.signal.aborted)setLoading(false);}
    })();
    return()=>c.abort();
  },[version]);
  function retry(){setLoading(true);reload(n=>n+1);}
  async function save(){
    if(saving.current||!policy||!hhmm(draft))return;
    saving.current=true;setBusy(true);setStatus("");
    try{
      const {data,error}=await requireSupabase().rpc("set_workday_deadline",{p_cutoff:draft,p_expected:policy.revision});
      if(error)throw error;
      if(data==="scheduled"||data==="refresh_required"){
        setStatus(data==="scheduled"?"Saved for the next Ghana day.":"Another reviewer changed the deadline. Check the latest setting.");
        retry();
      }else if(data==="must_precede_report")setStatus("Set the deadline before the morning Management report.");
      else if(data==="no_change")setStatus("That deadline is already saved.");
      else setStatus("The deadline wasn’t changed. Check the report schedule or try again.");
    }catch{setStatus("Save wasn’t confirmed. Checking the saved deadline before another attempt.");retry();}
    finally{saving.current=false;setBusy(false);}
  }
  return <Card aria-labelledby="workday-deadline-title">
    <CardHeader>
      <CardTitle id="workday-deadline-title">Staff plan deadline</CardTitle>
      <CardDescription>Ghana time. Changes start the next Ghana day. This setting does not enable streak scoring.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-3">
      {loading?<p role="status">Checking the saved deadline…</p>:policy?<form className="space-y-3" onSubmit={e=>{e.preventDefault();void save();}}>
        <p className="text-sm">Today: {policy.current} · Morning report: {policy.report??"unavailable"}</p>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">From {policy.next_day}
            <Input className="mt-1" aria-label="Plan submission deadline" type="time" min="08:00" max="16:59" step="60"
              value={draft} onChange={e=>setDraft(e.target.value)} required disabled={busy}/>
          </label>
          <Button type="submit" disabled={busy||!policy.report||draft===policy.next||!hhmm(draft)||draft>=policy.report}>
            {busy?"Saving…":"Save deadline"}
          </Button>
        </div>
        {policy.report&&hhmm(draft)&&draft>=policy.report&&<p className="text-muted-foreground text-sm">Set the deadline before the morning report.</p>}
      </form>:<Button type="button" variant="outline" onClick={retry}>Retry deadline</Button>}
      {status&&<p className="text-muted-foreground text-sm" role="status">{status}</p>}
    </CardContent>
  </Card>;
}
