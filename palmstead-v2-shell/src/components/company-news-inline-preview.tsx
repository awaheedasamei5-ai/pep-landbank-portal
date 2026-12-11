"use client";

import { useEffect, useRef, useState } from "react";
import { requireSupabase } from "@/lib/supabase.client";
import { NEWS_VIDEO_BUCKET } from "@/lib/company-news-video";
import { useAuthStore } from "@/stores/auth/auth-store";

const PREVIEW_SECONDS = 5;
const PREVIEW_LINK_SECONDS = 60;

// The parent mounts this only for the active, visible slide or list card.
// The private reader RPC and Storage checks still authorize the source.
export function CompanyNewsInlinePreview({id,onPlayed}:{id:string;onPlayed:()=>void}){
  const key=useAuthStore(s=>s.profile?.key);
  const [src,setSrc]=useState<string>();
  const [playing,setPlaying]=useState(false);
  const video=useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    if(!key)return;
    setSrc(undefined);
    setPlaying(false);
    const controller=new AbortController();
    const {signal}=controller;
    const stillCurrent=()=>!signal.aborted&&useAuthStore.getState().profile?.key===key;
    void (async()=>{
      try{
        const sb=requireSupabase();
        const {data,error}=await sb.rpc("get_company_news_video",{p_id:id}).abortSignal(signal);
        const object=data?.object_name;
        if(!stillCurrent()||error||typeof object!=="string"||!(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.mp4$/.test(object)))return;
        const {data: signed,error:signError}=await sb.storage.from(NEWS_VIDEO_BUCKET).createSignedUrl(object,PREVIEW_LINK_SECONDS);
        if(stillCurrent()&&!signError&&signed?.signedUrl)setSrc(signed.signedUrl);
      }catch{/* Keep the poster and manual player if preview cannot start. */}
    })();
    return()=>controller.abort();
  },[id,key]);
  useEffect(()=>{
    const player=video.current;
    return()=>{if(player){player.pause();player.removeAttribute("src");player.load();}};
  },[src]);
  function finish(){
    video.current?.pause();
    setPlaying(false);
    setSrc(undefined);
  }
  if(!src)return null;
  return <video ref={video} src={src} muted autoPlay playsInline preload="metadata" aria-hidden="true" tabIndex={-1}
    data-news-inline-preview
    className={"pointer-events-none absolute inset-0 size-full object-cover motion-safe:transition-opacity motion-safe:duration-300 "+(playing?"opacity-100":"opacity-0")}
    onPlaying={()=>{setPlaying(true);onPlayed();}} onEnded={finish} onError={finish}
    onTimeUpdate={()=>{if(video.current&&video.current.currentTime>=PREVIEW_SECONDS)finish();}}/>;
}
