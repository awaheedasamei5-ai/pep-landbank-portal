"use client";

import { useId, useRef, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { Check, Eye, EyeOff, Heart, MessageCircle, PartyPopper } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

const reaction = z.enum(["acknowledge","like","celebrate"]);
type Reaction=z.infer<typeof reaction>;
const reactions=[{value:"acknowledge",label:"Acknowledged",Icon:Check},{value:"like",label:"Like",Icon:Heart},{value:"celebrate",label:"Celebrate",Icon:PartyPopper}] as const;
const time=z.string().refine(v=>Number.isFinite(Date.parse(v)));
const cursor=z.object({at:time,id:z.string().uuid()});
type Cursor=z.infer<typeof cursor>;
const payload=z.object({
  can_post:z.boolean(),can_moderate:z.boolean().default(false),comment_count:z.number().int().min(0),
  comments:z.array(z.object({id:z.string().uuid(),author_name:z.string(),body:z.string().max(2000),created_at:time,hidden:z.boolean().default(false)})).max(12),
  next:cursor.nullable(),
  my_reaction:reaction.nullable(),
  reactions:z.object({acknowledge:z.number().int().nonnegative().optional(),like:z.number().int().nonnegative().optional(),celebrate:z.number().int().nonnegative().optional()}),
}).nullable();
const stamp=new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeStyle:"short",timeZone:"Africa/Accra"});

export function CompanyNewsDiscussion({id}:{id:string}){
  const profile=useAuthStore(s=>s.profile);
  const key=profile?.key;
  const qk=["company-news-discussion",key,id] as const;
  const qc=useQueryClient();
  const inputId=useId();
  const [body,setBody]=useState("");
  const [unconfirmed,setUnconfirmed]=useState< {id:string; body:string}|null >(null);
  const [newRow,setNewRow]=useState<string|null>(null);
  const [message,setMessage]=useState("");
  const submitGuard=useRef(false);
  const query=useInfiniteQuery<z.infer<typeof payload>,Error,InfiniteData<z.infer<typeof payload>>,typeof qk,Cursor|null>({
    queryKey:qk,enabled:!!key&&profile?.active===true,initialPageParam:null as Cursor|null,
    getNextPageParam:(last)=>last?.next??undefined,
    queryFn:async ({pageParam,signal})=>{
      const {data,error}=await requireSupabase().rpc("get_company_news_discussion",{p_id:id,p_before_at:pageParam?.at??null,p_before_id:pageParam?.id??null}).abortSignal(signal);
      if(error)throw error;
      return payload.parse(data);
    },retry:false,staleTime:0,gcTime:0,refetchOnWindowFocus:true,
  });
  const mutateReaction=useMutation({
    mutationFn:async (selected:Reaction|null)=>{
      const {error}=await requireSupabase().rpc("set_company_news_reaction",{p_id:id,p_reaction:selected});
      if(error)throw error;
    },
    onSuccess:()=>qc.invalidateQueries({queryKey:qk}),
  });
  const post=useMutation({
    mutationFn:async (draft:{id:string;body:string})=>{
      const {data,error}=await requireSupabase().rpc("post_company_news_comment",{p_id:id,p_comment:draft.id,p_body:draft.body});
      if(error||data!==draft.id)throw error??new Error("Comment not confirmed");
      return draft.id;
    },
  });
  const moderate=useMutation({
    mutationFn:async ({comment,hidden}:{comment:string;hidden:boolean})=>{
      const {data,error}=await requireSupabase().rpc("set_company_news_comment_hidden",{p_id:id,p_comment:comment,p_hidden:hidden});
      if(error||data!==hidden)throw error??new Error("Moderation not confirmed");
    },
    onSettled:()=>qc.invalidateQueries({queryKey:qk}),
  });
  const result=query.data?.pages[0];
  const loadError=query.isError&&!query.isFetchNextPageError;
  async function submit(){
    if(submitGuard.current||!result?.can_post)return;
    const value=body.trim();
    if(!value||value.length>2000)return;
    if(unconfirmed&&unconfirmed.body!==value)return;
    const item=unconfirmed??{id:crypto.randomUUID(),body:value};
    submitGuard.current=true;
    setUnconfirmed(item);setMessage("");
    try{
      const saved=await post.mutateAsync(item);
      setNewRow(saved);setBody("");setUnconfirmed(null);setMessage("Comment posted.");
      void qc.invalidateQueries({queryKey:qk});
    }catch{setMessage("Could not confirm the comment. Retry to check or finish posting it.");}
    finally{submitGuard.current=false;}
  }
  if(!key)return null;
  const rows=[...new Map((query.data?.pages??[]).flatMap(page=>page?.comments??[]).map(c=>[c.id,c])).values()];
  return <section aria-label="Discussion" className="mt-2 grid gap-3 rounded-xl border bg-card p-4">
    <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
      <MessageCircle className="size-4 text-primary" aria-hidden="true"/> Discussion
      {result&&!query.isRefetchError&&<span className="font-normal text-muted-foreground">· {result.comment_count} {result.comment_count===1?"comment":"comments"}</span>}
    </h3>
    {query.isPending&&!query.isPaused&&<p role="status" className="text-sm">Loading discussion…</p>}
    {(loadError||query.isPaused)&&<div role="alert" className="flex flex-wrap gap-2 text-sm">
      Could not load discussion. <Button type="button" variant="outline" size="sm" disabled={query.isPaused||query.isFetching} onClick={()=>void query.refetch()}>Retry discussion</Button>
    </div>}
    {!loadError&&result===null&&<p role="status" className="text-sm">This discussion is no longer available.</p>}
    {!loadError&&result&&<>
      <div className="flex flex-wrap gap-2" aria-label="Story reactions">
        {reactions.map(({value,label,Icon})=><Button key={value} type="button" size="sm" variant={result.my_reaction===value?"secondary":"outline"}
          aria-pressed={result.my_reaction===value} disabled={!result.can_post||mutateReaction.isPending||query.isRefetching}
          onClick={()=>mutateReaction.mutate(result.my_reaction===value?null:value)}>
          <Icon className="size-4" aria-hidden="true"/> {label} <span className="tabular-nums">{result.reactions[value]??0}</span>
        </Button>)}
      </div>
      {mutateReaction.isError&&<p role="alert" className="text-sm text-destructive">Could not confirm your reaction. Try again.</p>}
      {result.can_post ? <div className="grid gap-2">
        <label htmlFor={inputId} className="text-sm font-medium">Comment</label>
        <Textarea id={inputId} maxLength={2000} value={body} onChange={e=>setBody(e.target.value)} disabled={post.isPending||!!unconfirmed} placeholder="Add a question or response..." rows={2}/>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" disabled={post.isPending||!body.trim()} onClick={()=>void submit()}>
            {post.isPending?"Posting…":unconfirmed?"Retry comment":"Post comment"}
          </Button>
          {unconfirmed&&!post.isPending&&<Button type="button" variant="ghost" size="sm" onClick={()=>{setUnconfirmed(null);setMessage("Check the thread before posting a new copy.");void query.refetch();}}>Stop retrying</Button>}
          {message&&<p role={post.isError?"alert":"status"} className={post.isError?"text-sm text-destructive":"text-sm text-muted-foreground"}>{message}</p>}
        </div>
      </div> : <p className="text-xs text-muted-foreground">You can read this discussion. Posting and reacting require comment access.</p>}
      {moderate.isError&&<p role="alert" className="text-sm text-destructive">Could not confirm the change. Check the comment before trying again.</p>}
      {rows.length===0&&<p className="text-sm text-muted-foreground">No comments yet.</p>}
      <ol className="grid gap-2">
        {rows.map((row)=><li key={row.id}
          className={"grid gap-1 break-words rounded-lg border bg-muted/35 p-3 "+(newRow===row.id?"motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-200":"")}>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><span className="text-sm font-medium">{row.author_name}</span>
            <time className="text-xs text-muted-foreground" dateTime={row.created_at}>{stamp.format(new Date(row.created_at))}</time>
            {row.hidden&&<span className="rounded bg-muted px-2 py-0.5 text-xs text-muted-foreground">Hidden from staff</span>}
          </div><p className="whitespace-pre-wrap break-words text-sm">{row.body}</p>
          {result.can_moderate&&<Button type="button" size="sm" variant="ghost" className="w-fit"
            disabled={moderate.isPending||query.isRefetching} onClick={()=>moderate.mutate({comment:row.id,hidden:!row.hidden})}>
            {row.hidden?<Eye aria-hidden="true" />:<EyeOff aria-hidden="true" />}
            {row.hidden?"Restore comment":"Hide comment"}
          </Button>}
        </li>)}
      </ol>
      {query.isFetchNextPageError&&<p role="alert" className="text-sm text-destructive">Older comments could not be loaded.</p>}
      {query.hasNextPage&&<Button type="button" size="sm" variant="outline" className="w-fit" disabled={query.isFetching} onClick={()=>void query.fetchNextPage()}>
        {query.isFetchingNextPage?"Loading comments…":query.isFetchNextPageError?"Retry older comments":"Load older comments"}
      </Button>}
    </>}
  </section>;
}
