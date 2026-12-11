"use client";
import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { NEWS_VIDEO_BUCKET, NEWS_VIDEO_LINK_SECONDS } from "@/lib/company-news-video";

export function CompanyNewsVideoPlayer({ id, poster, onPlayRequested }: {id:string;poster?:string;onPlayRequested?:()=>void}) {
  const key=useAuthStore(s=>s.profile?.key);
  const [src,setSrc]=useState<string>();
  const [transcript,setTranscript]=useState<string>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const open=useRef(0);
  useEffect(()=>{return()=>{open.current++}},[key,id]);
  async function openVideo(playback: boolean){
    if(playback)onPlayRequested?.();
    const generation=++open.current;
    setBusy(true);setError("");if(playback)setSrc(undefined);
    try{
      const sb=requireSupabase();
      const {data,error:readError}=await sb.rpc("get_company_news_video",{p_id:id});
      if(readError||!data||!(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.mp4$/.test(data.object_name??""))||typeof data.transcript!=="string"||data.transcript.length>4000) throw Error("unavailable");
      if(open.current!==generation||useAuthStore.getState().profile?.key!==key)return;
      setTranscript(data.transcript);
      if(!playback)return;
      const signed=await sb.storage.from(NEWS_VIDEO_BUCKET).createSignedUrl(data.object_name,NEWS_VIDEO_LINK_SECONDS);
      if(signed.error||!signed.data?.signedUrl)throw Error("unavailable");
      const current=useAuthStore.getState().profile;
      if(open.current!==generation||current?.key!==key)return;
      setSrc(signed.data.signedUrl);
    }catch{if(open.current===generation)setError(playback?"This video could not be opened. It may no longer be available.":"Could not load the transcript.");}
    finally{if(open.current===generation)setBusy(false);}
  }
  return <section aria-label="Story video" className="grid gap-2 rounded-lg border p-3">
    {!src&&<Button type="button" variant="outline" className="w-fit" disabled={busy||!key} onClick={()=>void openVideo(true)}><Play aria-hidden="true"/>{busy?"Opening video…":error?"Retry video":"Play MP4"}</Button>}
    {src&&<video key={src} autoPlay playsInline controls preload="none" poster={poster} src={src} className="w-full max-h-[55dvh] rounded-lg bg-black"
      onError={()=>{setSrc(undefined);setError("Playback stopped. Retry for a fresh video link.");}} />}
    {error&&<p role="alert" className="text-sm text-muted-foreground">{error}</p>}
    {!transcript&&<Button type="button" variant="ghost" className="w-fit" disabled={busy||!key} onClick={()=>void openVideo(false)}>Read transcript</Button>}
    {transcript&&<details className="text-sm"><summary className="cursor-pointer font-medium">Transcript</summary><p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">{transcript}</p></details>}
  </section>;
}
