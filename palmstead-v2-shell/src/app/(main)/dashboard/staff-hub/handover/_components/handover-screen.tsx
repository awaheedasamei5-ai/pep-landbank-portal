"use client";

import { useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownUp, ArrowUpRight, Search, ShieldCheck } from "lucide-react";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { readCompleteRows } from "@/webnext/shared/lib/scopedEngagementRead";
import { HandoverArchive } from "./handover-archive";
import { archiveForHandover, pipelineForHandover, visibleHandoverOwners, type HandoverFilter, type HandoverOwner } from "./handover-routing";

type Person = {id:string;agent_key:string;name:string;department:string|null;active:boolean;role:string};

export async function readHandoverOwners(signal:AbortSignal):Promise<HandoverOwner[]> {
  const client=requireSupabase();
  const rows=await readCompleteRows<Person>(async(offset,size)=>{
    const {data,count,error}=await client.from("profiles")
      .select("agent_key,name,department,active,role",{count:"exact"})
      .eq("role","agent")
      .neq("agent_key","company")
      .order("agent_key")
      .range(offset,offset+size-1)
      .abortSignal(signal);
    if(error || !data)throw error??new Error("The staff roster is unavailable.");
    return {rows:data.map(row=>({...row,id:row.agent_key})),total:count};
  },r=>r.role==="agent" && typeof r.agent_key==="string" && !!r.agent_key && r.agent_key!=="company"
    && typeof r.name==="string" && typeof r.active==="boolean" && (r.department===null||typeof r.department==="string"));
  return rows.map(({id,agent_key,name,department,active})=>({id,agentKey:agent_key,name,department,active}));
}

export function HandoverScreen(){
  const profile=useAuthStore(s=>s.profile);
  const isManager=profile?.active===true && profile.role==="manager" && !!profile.key;
  const params=useSearchParams();
  const archived=params.getAll("archived");
  const roster=useQuery({
    queryKey:["staff-hub","handover-roster",profile?.key],
    queryFn:({signal})=>readHandoverOwners(signal),
    enabled:isManager,
    retry:false,
    refetchOnMount:"always",
  });
  const [query,setQuery]=useState("");
  const [filter,setFilter]=useState<HandoverFilter>("all");
  const people=useMemo(()=>roster.isSuccess && !roster.isPaused ? visibleHandoverOwners(roster.data,query,filter) : [],[roster.data,roster.isSuccess,roster.isPaused,query,filter]);
  if (archived.length) {
    const owner = archived.length === 1 && roster.isFetchedAfterMount && roster.isSuccess && !roster.isPaused
      ? roster.data.find(o => o.agentKey === archived[0]) : undefined;
    if (owner && isManager) return <HandoverArchive key={owner.agentKey} owner={owner}/>;
    if (isManager && !roster.isError && !roster.isPaused && !roster.isFetchedAfterMount)
      return <p role="status" className="text-sm text-muted-foreground">Checking the pipeline owner…</p>;
    return <div className="space-y-2">
      <p role="status">The pipeline owner could not be verified.</p>
      <Button asChild variant="outline"><Link href="/dashboard/staff-hub/handover">Back to staff</Link></Button>
    </div>;
  }
  return <div className="min-w-0 space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[.15em] text-muted-foreground">Staff Hub</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">Pipeline handover</h1>
        <p className="mt-1 text-sm text-muted-foreground">Find records owned by a current or inactive staff member.</p>
      </div>
      <Badge variant="outline"><ShieldCheck aria-hidden="true"/> Management only</Badge>
    </header>
    <Card className="border-blue-500/25 bg-blue-500/5">
      <CardContent className="flex gap-3 text-sm">
        <ArrowDownUp className="mt-0.5 size-4 shrink-0 text-blue-700 dark:text-blue-300" aria-hidden="true"/>
        <p>Open the staff member’s filtered register under your own Management login. Review the records, then use the existing assignment controls to hand them over. Use Archived leads to check records that are no longer in the active register. Opening either view does not change records or anyone’s access.</p>
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>Staff pipeline owners</CardTitle><CardDescription>Inactive staff appear here too, so company records don’t get left behind.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-3">
          <label className="grid min-w-0 flex-1 basis-52 gap-1.5 text-sm font-medium">Find staff
            <span className="relative"><Search className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-foreground" aria-hidden="true"/><Input type="search" className="h-11 pl-9" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Name or department"/></span>
          </label>
          <label className="grid min-w-36 gap-1.5 text-sm font-medium">Account status
            <select className="h-11 rounded-lg border bg-background px-3" value={filter} onChange={e=>setFilter(e.target.value as HandoverFilter)}>
              <option value="all">All staff</option><option value="inactive">Inactive</option><option value="active">Active</option>
            </select>
          </label>
        </div>
        {!isManager || roster.isError || roster.isPaused ? <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="text-sm text-muted-foreground">The roster could not be verified.</p>
          {isManager && <Button variant="outline" disabled={roster.isFetching||roster.isPaused} onClick={()=>void roster.refetch()}>Try again</Button>}
        </div> : roster.isPending ? <p role="status" className="text-sm text-muted-foreground">Loading staff roster…</p> :
        people.length===0 ? <p role="status" className="text-sm text-muted-foreground">No staff match these filters.</p> :
        <ul className="divide-y rounded-lg border" aria-label="Staff eligible for pipeline review">
          {people.map(person=><li key={person.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5">
            <div className="min-w-0"><p className="break-words text-sm font-semibold">{person.name}</p><p className="break-words text-xs text-muted-foreground">{person.department||"Department not recorded"}</p></div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={person.active?"secondary":"outline"}>{person.active?"Active":"Inactive"}</Badge>
              <Button asChild variant="outline" className="min-h-11"><Link href={pipelineForHandover(person.agentKey)} aria-label={`Open pipeline for ${person.name}`}>Open pipeline <ArrowUpRight aria-hidden="true"/></Link></Button>
              <Button asChild variant="outline" className="min-h-11"><Link href={archiveForHandover(person.agentKey)} aria-label={`Archived leads for ${person.name}`}>Archived leads</Link></Button>
            </div>
          </li>)}
        </ul>}
      </CardContent>
    </Card>
  </div>;
}
