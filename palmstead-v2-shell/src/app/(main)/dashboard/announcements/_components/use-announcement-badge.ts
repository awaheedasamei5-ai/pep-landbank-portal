"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { readCompleteRows } from "@/webnext/shared/lib/scopedEngagementRead";
import { unreadBadgeState, type AnnouncementWindow } from "./announcement-unread";

export async function fetchAnnouncementBadge(staffKey: string, signal: AbortSignal) {
  const sb=requireSupabase();
  const rows=await readCompleteRows<AnnouncementWindow>(async (offset,limit) => {
    const {data,count,error}=await sb.from("announcements")
      .select("id,publish_at,expires_at",{count:"exact"})
      .eq("active",true).order("id").range(offset,offset+limit-1).abortSignal(signal);
    if(error || !data) throw error ?? new Error("Notices unavailable");
    return {rows:data,total:count};
  },r=>typeof r.id==="string"&&typeof r.publish_at==="string"&&(r.expires_at===null||typeof r.expires_at==="string"));

  const now=Date.now();
  const usable=rows.filter(r=>r.expires_at===null||Date.parse(r.expires_at)>now);
  if(!usable.length)return {rows:usable,reads:new Set<string>()};

  // Usable includes future nonexpired notices wherever the viewer's RLS
  // allows them. Retain their acknowledgments across publication boundaries.
  // One small ID filter avoids growing with the viewer's old read history.
  // For unusually large active sets keep the existing complete paged read:
  // sharding into many requests could cost more than reading the history.
  const scopedIds=usable.length<=75 ? usable.map(r=>r.id).sort() : null;
  const allowedIds=scopedIds ? new Set(scopedIds) : null;
  const reads=await readCompleteRows<{id:string}>(async(offset,limit)=>{
    signal.throwIfAborted();
    let query=sb.from("announcement_reads")
      .select("announcement_id",{count:"exact"}).eq("staff_key",staffKey);
    if(scopedIds)query=query.in("announcement_id",scopedIds);
    const {data,count,error}=await query
      .order("announcement_id").range(offset,offset+limit-1).abortSignal(signal);
    if(error || !data) throw error ?? new Error("Read status unavailable");
    return {rows:data.map(r=>({id:r.announcement_id})),total:count};
  },r=>typeof r.id==="string"&&(!allowedIds||allowedIds.has(r.id)));
  return {rows:usable,reads:new Set(reads.map(r=>r.id))};
}

export function useAnnouncementBadge(staffKey: string | undefined, role: string | undefined) {
  // Keep the existing mutation invalidation prefixes, but never mix the badge
  // projection with full announcement content or another account's cache.
  const query=useQuery({
    queryKey:["announcements",staffKey,"badge",role],
    queryFn:({signal})=>{
      if(!staffKey)throw new Error("Staff session unavailable");
      return fetchAnnouncementBadge(staffKey,signal);
    },
    enabled:!!staffKey,
    staleTime:30_000,
  });
  const [clockRevision,tick]=useState(0);
  const state=query.isSuccess && !query.isPaused && staffKey
    ? unreadBadgeState(query.data.rows,query.data.reads,Date.now())
    : null;
  const next=state?.nextChange;
  useEffect(()=>{
    if(next==null||!Number.isFinite(next))return;
    const delay=Math.min(2_147_483_647,Math.max(1,next-Date.now()+1));
    const id=window.setTimeout(()=>tick(n=>n+1),delay);
    return ()=>window.clearTimeout(id);
  },[next,clockRevision]);
  return state?.count;
}
