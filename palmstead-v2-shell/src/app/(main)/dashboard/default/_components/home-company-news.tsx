"use client";

import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { CompanyNewsPdf } from "@/components/company-news-pdf";
import { CompanyNewsDiscussion } from "@/components/company-news-discussion";
import { CompanyNewsVideoPlayer } from "@/components/company-news-video-player";
import { CompanyNewsFeature, type FeaturedArticle } from "@/components/company-news-feature";
import { Button } from "@/components/ui/button";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useNavigationAccess } from "@/lib/permissions/use-navigation-access";

const timestamp = z.string().refine((value) => Number.isFinite(Date.parse(value)));
const safeLegacy = /^data:image\/(?:png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/;
const jpeg = /^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/;
const image = (limit:number)=>z.object({src:z.string().max(limit).regex(jpeg),alt:z.string().min(1).max(180)});
const briefSchema = z.object({
  server_now: timestamp,
  items: z.array(z.object({
    id: z.string().uuid(), headline: z.string(), summary: z.string().max(240).nullable(),
    category: z.string(), published_at: timestamp, expires_at: timestamp.nullable(),
    thumbnail:image(56_024).nullable(), thumbnail_revision:z.string().regex(/^[a-f0-9]{32}-[a-f0-9]{32}$/).nullable(), has_video:z.boolean().optional(),
  })).max(4),
});
const detailSchema = z.object({ body: z.string().max(10000), artwork:image(666_692).nullish(), has_video:z.boolean().optional(), has_pdf:z.boolean().optional(), legacy_artwork: z.string().max(1_500_000).regex(safeLegacy).nullable() }).nullable();
const displayCategory: Record<string,string> = {urgent:"Urgent notice",general:"General update",policy:"Policy",event:"Team event",closure:"Office closure",celebrate:"Celebration",newjoiner:"New joiner",meeting:"Meeting",it:"Systems update",ooo:"Out of office"};

function CompanyNewsReader({ id, profileKey }: {id: string; profileKey: string}) {
  const q = useQuery({
    queryKey:["announcements","home-reader",profileKey,id],
    queryFn:async ({signal}) => {
      const { data,error } = await requireSupabase().rpc("get_company_news_story",{p_id:id}).abortSignal(signal);
      if(error) throw error;
      return detailSchema.parse(data);
    },
    retry:false, staleTime:0, gcTime:0, refetchOnMount:"always",
  });
  const [imageFailed,setImageFailed] = useState(false);
  const unavailable=q.isError||q.isPaused;
  const failure=unavailable?<div className="grid gap-2" role="alert">
    <p>Could not load this story.</p><Button className="w-fit" variant="outline" onClick={()=>void q.refetch()} disabled={q.isPaused||q.isFetching}>Retry story</Button>
  </div>:null;
  if(q.data===undefined)return failure??<p role="status">Loading story…</p>;
  if(q.data===null)return failure??<p role="status">This story is no longer available.</p>;
  const artwork=q.data.artwork ?? (q.data.legacy_artwork?{src:q.data.legacy_artwork,alt:"Artwork accompanying this story"}:null);
  return <>
    {failure}
    <div className="space-y-3" hidden={unavailable}>
      {artwork&&!imageFailed&&<img src={artwork.src} alt={artwork.alt} className="mx-auto max-h-[74dvh] w-full rounded-lg bg-muted object-contain" onError={()=>setImageFailed(true)} />}
      {q.data.has_video&&<CompanyNewsVideoPlayer id={id} poster={artwork?.src}/>}
      <p className="max-w-[65ch] whitespace-pre-wrap break-words text-[15px] leading-relaxed sm:text-base">{q.data.body}</p>
      {q.data.has_pdf&&<CompanyNewsPdf id={id}/>}
      <CompanyNewsDiscussion id={id}/>
    </div>
  </>;
}

export function HomeCompanyNews({mode="default",motionPaused}:{mode?:"default"|"vision";motionPaused?:boolean}={}){
  const profile=useAuthStore(s=>s.profile);
  const access=useNavigationAccess(profile?.active ? profile.key : undefined,profile?.role==="manager");
  const permitted=profile?.active===true && (profile.role==="manager" || (access.isSuccess&&!access.isPaused&&access.data?.["announcements.view"]===true));
  if(!permitted||!profile?.key)return null;
  return <PermittedNews key={JSON.stringify([profile.key,profile.role])} profileKey={profile.key} role={profile.role} mode={mode} motionPaused={motionPaused}/>;
}

type NewsBrief=z.infer<typeof briefSchema>&{receivedAt:number};

function PermittedNews({profileKey,role,mode,motionPaused}:{profileKey:string;role:string;mode:"default"|"vision";motionPaused?:boolean}){
  const [revision,setRevision]=useState(0);
  const client=useQueryClient();
  const queryKey=["announcements","home","cached",profileKey,role] as const;
  const home=useQuery({
    queryKey,
    queryFn:async ({signal})=>{
      const previous=client.getQueryData<NewsBrief>(queryKey);
      const cached=new Map(previous?.items.filter(row=>row.thumbnail&&row.thumbnail_revision).map(row=>[row.id,row]));
      const p_known=Object.fromEntries([...cached].map(([id,row])=>[id,row.thumbnail_revision]));
      const {data,error}=await requireSupabase().rpc("get_company_news_home_cached",{p_known}).abortSignal(signal);
      if(error)throw error;
      const next=briefSchema.parse(data);
      const items=next.items.map(row=>{
        const old=cached.get(row.id);
        return {...row,thumbnail:row.thumbnail??(old&&old.thumbnail_revision===row.thumbnail_revision?old.thumbnail:null)};
      });
      return {...next,items,receivedAt:Date.now()};
    },
    retry:false,staleTime:0,gcTime:0,refetchInterval:25_000,refetchIntervalInBackground:false,refetchOnWindowFocus:"always",
  });
  const brief=home.isSuccess&&!home.isPaused?home.data:undefined;
  const serverNow=brief ? Date.parse(brief.server_now)+Math.max(0,Date.now()-brief.receivedAt) : 0;
  const expires=brief?.items.reduce((soonest,row)=>row.expires_at && Date.parse(row.expires_at)>serverNow ? Math.min(soonest,Date.parse(row.expires_at)) : soonest,Infinity);
  const refresh=home.refetch;
  useEffect(()=>{
    if(expires===undefined||!Number.isFinite(expires))return;
    const id=window.setTimeout(()=>{setRevision(n=>n+1);void refresh();},Math.min(2_147_483_647,Math.max(1,expires-serverNow+10)));
    return ()=>window.clearTimeout(id);
  },[expires,serverNow,refresh,revision]);
  if(!brief)return null;
  const posts:FeaturedArticle[]=brief.items.filter((row)=>!row.expires_at||Date.parse(row.expires_at)>serverNow).map((row)=>({
    id:row.id,headline:row.headline,summary:row.summary??"",category:displayCategory[row.category]??"Company update",
    publishedAt:row.published_at,urgent:row.category==="urgent",hasVideo:row.has_video,
    artwork:row.thumbnail?{thumbnail:row.thumbnail.src,alt:row.thumbnail.alt}:undefined,
  }));
  return <CompanyNewsFeature key={profileKey} posts={posts} compact={mode==="vision"} motionPaused={motionPaused} renderReader={(post)=><CompanyNewsReader id={post.id} profileKey={profileKey}/>}/>;
}
