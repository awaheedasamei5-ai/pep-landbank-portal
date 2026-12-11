"use client";

import { useEffect, useRef, useState } from "react";
import { requireSupabase } from "@/lib/supabase.client";
import { NEWS_VIDEO_BUCKET, NEWS_VIDEO_LINK_SECONDS } from "@/lib/company-news-video";
import { useAuthStore } from "@/stores/auth/auth-store";

const MAX_PREVIEW_BYTES=300_000;

// Only active visible slides may fetch a small, verified MP4. Larger
// originals stay behind the story player's explicit Play control.
export function CompanyNewsInlinePreview({id,onPlayed}:{id:string;onPlayed:()=>void}){
  const key=useAuthStore(s=>s.profile?.key);
  const [src,setSrc]=useState<string>();
  const [playing,setPlaying]=useState(false);
  const video=useRef<HTMLVideoElement>(null);
  useEffect(()=>{
    if(!key)return;
    const controller=new AbortController();
    const {signal}=controller;
    const stillCurrent=()=>!signal.aborted&&useAuthStore.getState().profile?.key===key;
    let localUrl:string|undefined;
    void (async()=>{
      try {
        const sb=requireSupabase();
        const {data,error}=await sb.rpc("get_company_news_video_preview",{p_id:id}).abortSignal(signal);
        if(!stillCurrent()||error||typeof data?.object_name!=="string"||!(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.mp4$/.test(data.object_name)))return;
        const sign=await sb.storage.from(NEWS_VIDEO_BUCKET).createSignedUrl(data.object_name,NEWS_VIDEO_LINK_SECONDS);
        if(!stillCurrent()||sign.error||!sign.data?.signedUrl)return;
        const response=await fetch(sign.data.signedUrl,{signal, credentials:"omit",cache:"no-store"});
        const length=response.headers.get("content-length");
        if(!response.ok||(length!==null&&Number(length)>MAX_PREVIEW_BYTES)){controller.abort();return;}
        if(!response.body||response.headers.get("content-type")?.split(";")[0]!=="video/mp4"){
          controller.abort();return;
        }
        const reader=response.body.getReader();
        const bytes=new Uint8Array(MAX_PREVIEW_BYTES);
        let used=0;
        try {
          for(;;){
            const result=await reader.read();
            if(result.done)break;
            if(used+result.value.byteLength>MAX_PREVIEW_BYTES){controller.abort();return;}
            bytes.set(result.value,used);
            used+=result.value.byteLength;
          }
        } finally { reader.releaseLock(); }
        if(!stillCurrent()||used===0)return;
        localUrl=URL.createObjectURL(new Blob([bytes.subarray(0,used)],{type:"video/mp4"}));
        setSrc(localUrl);
      }catch{/* Keep the poster and story link if autoplay is unavailable. */}
    })();
    return()=>{controller.abort();if(localUrl)URL.revokeObjectURL(localUrl);};
  },[id,key]);
  useEffect(()=>{
    const player=video.current;
    return()=>{player?.pause();};
  },[src]);
  if(!src)return null;
  return <video ref={video} src={src} muted autoPlay playsInline preload="metadata" aria-hidden="true" tabIndex={-1}
    className={"pointer-events-none absolute inset-0 size-full bg-black object-contain motion-safe:transition-opacity motion-safe:duration-300 "+(playing?"opacity-100":"opacity-0")}
    onPlaying={()=>{setPlaying(true);onPlayed();}} onError={()=>setPlaying(false)}
    onTimeUpdate={()=>{if(video.current&&video.current.currentTime>=5)video.current.pause();}}/>;
}
