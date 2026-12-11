"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { formatDistanceToNow } from "date-fns";
import { Temporal } from "temporal-polyfill";
import { CalendarClock, Megaphone, MessageCircle, Plus, Users, X } from "lucide-react";

import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { PageHeader } from "@/components/page-header";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { SubmitButton } from "@/components/submit-button";
import { Textarea } from "@/components/ui/textarea";
import { CompanyNewsDiscussion } from "@/components/company-news-discussion";
import { CompanyNewsPdf } from "@/components/company-news-pdf";
import { verifyNewsPdf } from "@/lib/company-news-pdf";
import { CompanyNewsVideoPlayer } from "@/components/company-news-video-player";
import { CompanyNewsInlinePreview } from "@/components/company-news-inline-preview";
import { verifyNewsVideo } from "@/lib/company-news-video";
import { prepareNewsImage, frameNewsThumbnail, FULL_NEWS_FRAMING, type DraftNewsImage } from "@/lib/company-news-image";
import { useAuthStore } from "@/stores/auth/auth-store";
import {
  ANNOUNCEMENT_CATEGORIES,
  type Announcement,
  type AnnouncementAudience,
  type AnnouncementCategory,
  useAnnouncements,
  useCreateAnnouncement,
  useMarkAnnouncementRead,
  useRetractAnnouncement,
} from "./use-announcements";

const GHANA_ZONE="Africa/Accra";
const ghanaScheduleDisplay=new Intl.DateTimeFormat("en-GH",{
  timeZone:GHANA_ZONE,dateStyle:"medium",timeStyle:"short",hourCycle:"h23",
});

function parseGhanaSchedule(value:string):Date|null{
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(value))return null;
  try {
    const when=Temporal.PlainDateTime.from(value).toZonedDateTime(GHANA_ZONE,{disambiguation:"reject"});
    return new Date(when.epochMilliseconds);
  }catch{return null;}
}

const CATEGORY_LABEL: Record<string, string> = Object.fromEntries(ANNOUNCEMENT_CATEGORIES.map((c) => [c.value, c.label]));

function ArchiveArtwork({ announcementId }: {announcementId:string}) {
  const key=useAuthStore(s=>s.profile?.key);
  const q=useQuery({
    queryKey:["announcements","artwork",key,announcementId],
    enabled:Boolean(key),retry:false,staleTime:0,gcTime:0,refetchOnMount:"always",
    queryFn:async ({signal})=>{
      const {data,error}=await requireSupabase().rpc("read_company_news_image",{p_id:announcementId,p_thumb:false}).abortSignal(signal);
      if(error)throw error;
      if(!data)return null;
      if(typeof data.src!=="string"||data.src.length>666_692||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(data.src)||typeof data.alt!=="string"||data.alt.length>180)throw Error("Image unavailable");
      return {src:data.src,alt:data.alt};
    },
  });
  if(q.isPaused||q.isError)return <p className="mt-2 text-sm" role="alert">Could not load the image. <button type="button" className="underline" disabled={q.isPaused} onClick={()=>void q.refetch()}>Retry</button></p>;
  if(q.isPending||q.isFetching)return <p className="mt-2 text-sm" role="status">Loading image…</p>;
  if(!q.data)return <p className="mt-2 text-sm" role="status">Image is no longer available.</p>;
  return <img src={q.data.src} alt={q.data.alt} className="mt-3 max-h-[55dvh] w-full rounded-lg bg-muted object-contain"/>;
}

function AnnouncementCard({ announcement, isManager, now, autoVideo, onManualVideo }: {
  announcement: Announcement; isManager: boolean; now: number; autoVideo?: boolean; onManualVideo?: () => void;
}) {
  const markRead = useMarkAnnouncementRead(useAuthStore((s) => s.profile?.key));
  const retract = useRetractAnnouncement();
  const [showRetract,setShowRetract]=useState(false);
  const retracting=useRef(false);
  async function confirmRetraction(){
    if(retracting.current)return;
    retracting.current=true;
    try{
      await retract.mutateAsync(announcement.id);
      setShowRetract(false);
    }catch{/* Keep the confirmation open with the failure message. */}
    finally{retracting.current=false;}
  }
  const [showComments, setShowComments] = useState(false);
  const [showArtwork,setShowArtwork]=useState(false);
  const [playedPreview,setPlayedPreview]=useState(false);
  const scheduled = announcement.active && new Date(announcement.publishAt).getTime() > now;
  const past = !announcement.active || (!!announcement.expiresAt && new Date(announcement.expiresAt).getTime() <= now);

  return (
    <Card id={`announcement-${announcement.id}`} className={`target:ring-2 target:ring-primary/50 ${past ? "bg-card" : !announcement.isRead ? "border-primary/30 bg-gradient-to-br from-primary/10 via-card to-card" : "border-border/75 bg-gradient-to-br from-muted/60 via-card to-card"}`}>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              {!announcement.isRead && <span className="size-2 rounded-full bg-primary" />}
              <CardTitle className="min-w-0 text-base break-words">{announcement.title}</CardTitle>
              <Badge variant="outline">{CATEGORY_LABEL[announcement.category] ?? announcement.category}</Badge>
              {scheduled && <Badge variant="secondary">Scheduled</Badge>}
              {past && <Badge variant="outline">{announcement.active ? "Expired" : "Retracted"}</Badge>}
              {isManager && <Badge variant={announcement.featureOnHome && !past && !scheduled ? "secondary" : "outline"}>
                {!announcement.featureOnHome ? "News page only" : past ? "Off Home" : scheduled ? "Scheduled for Home" : "Eligible for Home"}
              </Badge>}
            </div>
            <CardDescription>
              {scheduled ? "Publishes " : "Published "}{formatDistanceToNow(new Date(announcement.publishAt), { addSuffix: true })}
              {announcement.audience === "management" ? " · Management only" : " · All staff"}
            </CardDescription>
          </div>
          {isManager && announcement.active && (
            <AlertDialog open={showRetract} onOpenChange={open=>{if(retracting.current)return;retract.reset();setShowRetract(open);}}>
              <AlertDialogTrigger asChild>
                <Button variant="ghost" size="sm" type="button" aria-label={`Retract ${announcement.title}`}>
                  <X className="size-4" aria-hidden="true" /> Retract
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent className="max-h-[92dvh] overflow-y-auto">
                <AlertDialogHeader>
                  <AlertDialogTitle>Retract this post?</AlertDialogTitle>
                  <AlertDialogDescription>
                    <strong className="break-words text-foreground">{announcement.title}</strong> will no longer appear on Home or the staff News page. Management can still find it in Past updates.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                {retract.isError && <p role="alert" className="text-sm text-destructive">Couldn’t confirm the retraction. Try again or close this and refresh Company News.</p>}
                <AlertDialogFooter>
                  <AlertDialogCancel disabled={retract.isPending}>Keep post</AlertDialogCancel>
                  <Button type="button" variant="destructive" disabled={retract.isPending} onClick={()=>void confirmRetraction()}>
                    {retract.isPending?"Retracting…":"Retract post"}
                  </Button>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <p className="whitespace-pre-wrap text-sm">{announcement.body}</p>
        <div className="mt-3 flex items-center gap-4 text-muted-foreground text-xs">
          {isManager && (
            <span className="flex items-center gap-1">
              <Users className="size-3" />
              {announcement.readCount} seen
            </span>
          )}
          {!scheduled && !past && <button type="button" className="flex items-center gap-1 hover:underline" onClick={() => setShowComments((v) => !v)}>
            <MessageCircle className="size-3" />
            Discussion
          </button>}
          {!scheduled && !past && !announcement.isRead && (
            <Button size="sm" variant="outline" className="ml-auto min-h-6 text-xs" disabled={markRead.isPending} onClick={() => {
              if (!markRead.isPending) markRead.mutate(announcement.id);
            }}>
              {markRead.isPaused ? "Waiting for connection…" : markRead.isPending ? "Marking as read…" : markRead.isError ? "Retry mark as read" : "Mark as read"}
            </Button>
          )}
        </div>
        {!scheduled&&!past&&!announcement.isRead&&markRead.isError&&(
          <p role="alert" className="mt-2 text-xs text-destructive">Couldn’t confirm this was marked as read. Please try again.</p>
        )}
        {!scheduled&&!past&&announcement.hasPrivateImage&&<div className="mt-3">
          <Button type="button" size="sm" variant="outline" aria-expanded={showArtwork} onClick={()=>setShowArtwork(v=>!v)}>{showArtwork?"Hide artwork":"View artwork"}</Button>
          {showArtwork&&<ArchiveArtwork announcementId={announcement.id}/>}
        </div>}
        {!scheduled&&!past&&announcement.hasPdf&&<div className="mt-3"><CompanyNewsPdf id={announcement.id}/></div>}
        {!scheduled&&!past&&announcement.hasVideo&&<div className="mt-3 max-w-xl">
          {!playedPreview&&<div data-news-preview-id={announcement.id}
            className="relative mb-2 grid aspect-video place-items-center overflow-hidden rounded-lg bg-gradient-to-br from-primary/30 via-primary/10 to-muted">
            <span className="rounded-full bg-background/90 px-3 py-1.5 text-xs font-medium text-foreground">Video · open for sound</span>
            {autoVideo&&<CompanyNewsInlinePreview id={announcement.id} onPlayed={()=>{}} />}
          </div>}
          <CompanyNewsVideoPlayer id={announcement.id} onPlayRequested={()=>{setPlayedPreview(true);onManualVideo?.();}}/>
        </div>}
        {!scheduled && !past && showComments && <CompanyNewsDiscussion id={announcement.id} />}
      </CardContent>
    </Card>
  );
}

function ComposeForm({ onDone }: { onDone: () => void }) {
  const profile = useAuthStore((s) => s.profile);
  const createAnnouncement = useCreateAnnouncement(profile?.key);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [category, setCategory] = useState<AnnouncementCategory>("general");
  const [audience, setAudience] = useState<AnnouncementAudience>("staff");
  const [publishAt, setPublishAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const publication=parseGhanaSchedule(publishAt);
  const expiration=parseGhanaSchedule(expiresAt);
  const publicationMs=publication?.getTime();
  const [scheduleClock,setScheduleClock]=useState(()=>Date.now());
  useEffect(()=>{
    if(publicationMs===undefined)return;
    const refresh=()=>setScheduleClock(Date.now());
    const delay=publicationMs-Date.now();
    const timer=delay>0?window.setTimeout(refresh,Math.min(delay+20,2_147_000_000)):undefined;
    document.addEventListener("visibilitychange",refresh);
    return()=>{if(timer!==undefined)window.clearTimeout(timer);document.removeEventListener("visibilitychange",refresh);};
  },[publicationMs,scheduleClock]);

  const [featureOnHome, setFeatureOnHome] = useState(false);
  const [homeSummary, setHomeSummary] = useState("");
  const [artwork,setArtwork] = useState<DraftNewsImage|null>(null);
  const [artworkAlt,setArtworkAlt] = useState("");
  const [imagePending,setImagePending] = useState(false);
  const [imageError,setImageError] = useState("");
  const imageSelection = useRef(0);
  const [framing,setFraming]=useState(FULL_NEWS_FRAMING);
  const [framed,setFramed]=useState<{framing:typeof FULL_NEWS_FRAMING;source:string;thumbnail?:string;error?:string}>();
  const adjusted=artwork&&framed?.framing===framing&&framed.source===artwork.full?framed:undefined;
  const cropPending=!!artwork&&framing.zoom>1&&!adjusted;
  const cropError=framing.zoom>1?adjusted?.error:undefined;
  const thumbnail=framing.zoom>1?adjusted?.thumbnail:artwork?.thumbnail;
  useEffect(()=>{
    if(!artwork||framing.zoom===1)return;
    let current=true;
    const source=artwork.full;
    const timer=window.setTimeout(()=>{
      void frameNewsThumbnail(source,framing).then(
        thumbnail=>{if(current)setFramed({framing,source,thumbnail});},
        ()=>{if(current)setFramed({framing,source,error:"Could not make that crop. Reset the frame and try again."});},
      );
    },100);
    return()=>{current=false;window.clearTimeout(timer);};
  },[artwork,framing]);
  const [video,setVideo]=useState<{file:File;objectId:string}|null>(null);
  const [videoPending,setVideoPending]=useState(false);
  const [videoError,setVideoError]=useState("");
  const [transcript,setTranscript]=useState("");
  const videoSelection=useRef(0);
  const [pdf,setPdf]=useState<{file:File;name:string}|null>(null);
  const [pdfPending,setPdfPending]=useState(false);
  const [pdfError,setPdfError]=useState("");
  const pdfSelection=useRef(0);
  async function choosePdf(file:File|undefined){
    const token=++pdfSelection.current;
    setPdf(null);setPdfError("");setPdfPending(!!file);
    if(!file)return;
    try{
      const name=await verifyNewsPdf(file);
      if(pdfSelection.current===token)setPdf({file,name});
    }catch(error){
      if(pdfSelection.current===token)setPdfError(error instanceof Error?error.message:"Could not read this PDF.");
    }finally{
      if(pdfSelection.current===token)setPdfPending(false);
    }
  }

  async function chooseVideo(file:File|undefined){
    const token=++videoSelection.current;
    setVideo(null);setTranscript("");setVideoError("");
    if(!file){setVideoPending(false);return;}
    setVideoPending(true);
    try{
      await verifyNewsVideo(file);
      if(videoSelection.current===token)setVideo({file,objectId:crypto.randomUUID()});
    }catch(error){
      if(videoSelection.current===token)setVideoError(error instanceof Error?error.message:"Could not prepare the video.");
    }finally{if(videoSelection.current===token)setVideoPending(false);}
  }

  async function chooseArtwork(file: File | undefined) {
    const token=++imageSelection.current;
    setArtwork(null);setImageError("");setArtworkAlt("");setFraming(FULL_NEWS_FRAMING);setFramed(undefined);
    if(!file){setImagePending(false);return;}
    setImagePending(true);
    try{
      const next=await prepareNewsImage(file);
      if(token===imageSelection.current)setArtwork(next);
    }catch(error){
      if(token===imageSelection.current)setImageError(error instanceof Error?error.message:"Could not prepare the image.");
    }finally{
      if(token===imageSelection.current)setImagePending(false);
    }
  }
  const [error, setError] = useState("");

  const submission = useRef<Parameters<typeof createAnnouncement.mutateAsync>[0] | null>(null);
  const inFlight = useRef(false);
  const [unconfirmed, setUnconfirmed] = useState(false);

  async function submit() {
    if (inFlight.current) return;
    if (!submission.current) {
      if (imagePending || imageError || cropPending || cropError || videoPending || videoError || pdfPending || pdfError) return;
      if (video && !transcript.trim()) { setError("Add a transcript before publishing the video."); return; }
      if (artwork && !artworkAlt.trim()) { setError("Describe the artwork before publishing."); return; }
      if (!title.trim() || !body.trim()) { setError("Enter a title and message."); return; }
      const publishTime = publishAt ? publication : new Date();
      const expiryTime = expiration;
      if (!publishTime || (expiresAt && !expiryTime)) { setError("Enter a valid Ghana date and time."); return; }
      if (expiryTime && expiryTime <= publishTime) { setError("Expiry must be after the publication time."); return; }
      submission.current = {
        requestId: crypto.randomUUID(), title: title.trim(), body: body.trim(), category, audience,
        publishAt: publishTime.toISOString(), expiresAt: expiryTime?.toISOString() ?? null,
        featureOnHome, homeSummary: featureOnHome ? homeSummary.trim() || null : null,
        artwork: artwork ? { ...artwork, thumbnail:thumbnail??artwork.thumbnail, alt: artworkAlt.trim() } : undefined,
        video: video ? { ...video, transcript: transcript.trim() } : undefined,
        pdf:pdf??undefined,
      };
    }
    setError("");
    inFlight.current = true;
    try {
      await createAnnouncement.mutateAsync(submission.current);
    } catch (failure) {
      const code = failure && typeof failure === "object" && "code" in failure ? failure.code : null;
      if (!unconfirmed && (code === "22023" || code === "23514" || code === "42501")) {
        submission.current = null;
        setError("The update was rejected. Check the details and your access before trying again.");
      } else {
        setUnconfirmed(true);
        setError("Publication couldn’t be confirmed. Retry this update instead of creating another copy.");
      }
      return;
    } finally {
      inFlight.current = false;
    }
    submission.current = null;
    setUnconfirmed(false);
    setTitle("");
    setBody("");
    setCategory("general");
    setAudience("staff");
    setPublishAt("");
    setExpiresAt("");
    setFeatureOnHome(false);
    setHomeSummary("");
    setArtwork(null);setArtworkAlt("");setVideo(null);setTranscript("");setPdf(null);
    onDone();
  }

  return (
    <Card className="mb-4">
      <CardContent className="grid gap-3 pt-6">
        <fieldset disabled={unconfirmed || createAnnouncement.isPending} inert={unconfirmed || createAnnouncement.isPending} className="grid min-w-0 gap-3">
        <div><label htmlFor="announcement-title" className="mb-1 block text-sm font-medium">Headline</label><Input id="announcement-title" placeholder="What should everyone know?" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
        <div><label htmlFor="announcement-body" className="mb-1 block text-sm font-medium">Message</label><Textarea id="announcement-body" placeholder="Share the details and any next step." maxLength={10000} value={body} onChange={(e) => setBody(e.target.value)} rows={5} /></div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={category} onValueChange={(v) => setCategory(v as AnnouncementCategory)}>
            <SelectTrigger className="w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {ANNOUNCEMENT_CATEGORIES.map((c) => (
                <SelectItem key={c.value} value={c.value}>
                  {c.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={audience} onValueChange={(v) => setAudience(v as AnnouncementAudience)}>
            <SelectTrigger className="w-48" aria-label="Audience"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="staff">All staff</SelectItem>
              <SelectItem value="management">Management only</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label htmlFor="announcement-publish" className="mb-1 block text-sm font-medium">Publish at (Ghana time)</label><Input id="announcement-publish" type="datetime-local" value={publishAt} onChange={(e) => {setScheduleClock(Date.now());setPublishAt(e.target.value);}} /><p className="mt-1 text-xs text-muted-foreground">{publication?`Ghana: ${ghanaScheduleDisplay.format(publication)}`:"Leave blank to publish now."}</p></div>
          <div><label htmlFor="announcement-expiry" className="mb-1 block text-sm font-medium">Expires at (Ghana time)</label><Input id="announcement-expiry" type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} /><p className="mt-1 text-xs text-muted-foreground">{expiration?`Ghana: ${ghanaScheduleDisplay.format(expiration)}`:"Optional; the post stays available until then."}</p></div>
        </div>
        <div className="grid gap-2 rounded-lg border p-3">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" className="size-4 accent-primary" checked={featureOnHome} onChange={(e)=>setFeatureOnHome(e.target.checked)}/> Feature on Home
          </label>
          <p className="text-xs text-muted-foreground">The card will appear only while this post is published, and only for the selected audience.</p>
          {featureOnHome && <div className="grid gap-1">
            <label htmlFor="ann-home-summary" className="text-sm font-medium">Short summary</label>
            <Input id="ann-home-summary" maxLength={240} placeholder="One line explaining why this matters" value={homeSummary} onChange={(e)=>setHomeSummary(e.target.value)}/>
          </div>}
        </div>
        <div className="grid gap-2 rounded-lg border p-3">
          <label htmlFor="ann-artwork" className="text-sm font-medium">Story image <span className="font-normal text-muted-foreground">(optional)</span></label>
          <Input id="ann-artwork" type="file" accept="image/jpeg,image/png" disabled={createAnnouncement.isPending}
            onChange={(event)=>void chooseArtwork(event.target.files?.[0])}/>
          <p className="text-xs text-muted-foreground">JPEG or PNG up to 8 MB. Home shows the whole image unless you zoom in. The story always keeps the original framing.</p>
          {imagePending&&<p role="status" className="text-sm">Preparing image…</p>}
          {imageError&&<p role="alert" className="text-sm text-destructive">{imageError}</p>}
          {(artwork || imageError || imagePending)&&<Button className="w-fit" type="button" variant="ghost" size="sm" disabled={createAnnouncement.isPending} onClick={()=>{
            void chooseArtwork(undefined);
            const input=document.getElementById("ann-artwork") as HTMLInputElement|null;
            if(input)input.value="";
          }}>Remove image</Button>}
          {artwork&&<div className="grid gap-2 sm:grid-cols-2">
            <div><p className="mb-1 text-xs font-medium">Home preview</p><img src={thumbnail??artwork.thumbnail} alt="" className="aspect-video w-full rounded-lg bg-muted object-cover object-center"/></div>
            <div><p className="mb-1 text-xs font-medium">Story image</p><img src={artwork.full} alt="" className="h-48 w-full rounded-lg bg-muted object-contain"/></div>
            <div className="grid gap-3 rounded-lg bg-muted/50 p-3 sm:col-span-2">
              <label className="grid gap-1 text-sm font-medium">Zoom Home preview <span className="text-xs font-normal tabular-nums">{Math.round(framing.zoom*100)}%</span>
                <input aria-label="Zoom Home preview" type="range" min={1} max={3} step={0.05} value={framing.zoom}
                  onChange={e=>setFraming(f=>({...f,zoom:Number(e.target.value)}))} className="w-full accent-primary"/>
              </label>
              {framing.zoom>1&&<div className="grid gap-2 sm:grid-cols-2">{(["horizontal","vertical"] as const).map(axis=><label key={axis} className="grid gap-1 text-sm">
                {axis==="horizontal"?"Move left or right":"Move up or down"}
                <input type="range" min={0} max={100} value={framing[axis]} className="w-full accent-primary"
                  onChange={e=>setFraming(f=>({...f,[axis]:Number(e.target.value)}))}/>
              </label>)}</div>}
              <Button size="sm" variant="outline" type="button" className="w-fit" disabled={framing.zoom===1} onClick={()=>setFraming(FULL_NEWS_FRAMING)}>Fit whole image</Button>
              {cropPending&&<p role="status" className="text-xs">Updating preview…</p>}
              {cropError&&<p role="alert" className="text-xs text-destructive">{cropError}</p>}
            </div>
            <div className="grid gap-1 sm:col-span-2"><label htmlFor="ann-artwork-alt" className="text-sm font-medium">Image description</label>
              <Input id="ann-artwork-alt" maxLength={180} value={artworkAlt} onChange={(e)=>setArtworkAlt(e.target.value)} placeholder="Describe the image for someone who can’t see it."/>
            </div>
          </div>}
        </div>
        <div className="grid gap-2 rounded-lg border p-3">
          <label htmlFor="ann-video" className="text-sm font-medium">MP4 video <span className="font-normal text-muted-foreground">(optional)</span></label>
          <Input id="ann-video" type="file" accept="video/mp4,.mp4" disabled={createAnnouncement.isPending}
            onChange={(e)=>void chooseVideo(e.target.files?.[0])}/>
          <p className="text-xs text-muted-foreground">Recommended: 1920 × 1080 px and 10–15 seconds. MP4 up to 6 MB. Featured stories can play a muted preview on Home. Open the story to play with sound.</p>
          {videoPending&&<p role="status" className="text-sm">Checking video…</p>}
          {videoError&&<p role="alert" className="text-sm text-destructive">{videoError}</p>}
          {(video||videoError||videoPending)&&<Button type="button" variant="ghost" size="sm" className="w-fit" disabled={createAnnouncement.isPending}
            onClick={()=>{void chooseVideo(undefined);const input=document.getElementById("ann-video") as HTMLInputElement|null;if(input)input.value="";}}>Remove MP4</Button>}
          {video&&<div className="grid gap-1"><label htmlFor="ann-transcript" className="text-sm font-medium">Video transcript</label>
            <Textarea id="ann-transcript" rows={3} maxLength={4000} value={transcript} onChange={(e)=>setTranscript(e.target.value)} placeholder="Write the spoken words and any important visual information."/>
          </div>}
        </div>
        <div className="grid gap-2 rounded-lg border p-3">
          <label htmlFor="ann-pdf" className="text-sm font-medium">PDF attachment <span className="font-normal text-muted-foreground">(optional)</span></label>
          <Input id="ann-pdf" type="file" accept="application/pdf,.pdf" onChange={e=>void choosePdf(e.target.files?.[0])}/>
          <p className="text-xs text-muted-foreground">One PDF up to 6 MB. Only the story’s audience can download it.</p>
          {pdfPending&&<p role="status" className="text-sm">Checking PDF…</p>}
          {pdfError&&<p role="alert" className="text-sm text-destructive">{pdfError}</p>}
          {pdf&&<p className="break-words text-sm font-medium text-primary">{pdf.name}</p>}
          {(pdf||pdfPending||pdfError)&&<Button type="button" variant="ghost" size="sm" className="w-fit" onClick={()=>{
            void choosePdf(undefined);const input=document.getElementById("ann-pdf") as HTMLInputElement|null;if(input)input.value="";
          }}>Remove PDF</Button>}
        </div>
        </fieldset>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="flex justify-end gap-2">
          {!unconfirmed && <Button type="button" variant="ghost" disabled={createAnnouncement.isPending} onClick={onDone}>Cancel</Button>}
          <SubmitButton type="button" disabled={imagePending||videoPending||cropPending||Boolean(cropError)||Boolean(imageError)||Boolean(videoError)||pdfPending||Boolean(pdfError)} loading={createAnnouncement.isPending} onClick={submit} className="ml-auto">
            {unconfirmed ? "Retry publication" : publicationMs!==undefined && publicationMs>scheduleClock ? "Schedule update" : "Publish update"}
          </SubmitButton>
        </div>
      </CardContent>
    </Card>
  );
}

export function AnnouncementsScreen() {
  const profile = useAuthStore((s) => s.profile);
  const isManager = profile?.role === "manager";
  const { data, dataUpdatedAt, isLoading, isError, isPaused, refetch } = useAnnouncements(profile?.key, !isManager);
  const openedHash = useRef<string | null>(null);
  useEffect(() => {
    if (!data?.length) return;
    const hash = window.location.hash.slice(1);
    if (!hash.startsWith("announcement-") || openedHash.current === hash) return;
    const id = hash.slice("announcement-".length);
    if (!data.some((item) => item.id === id)) return;
    openedHash.current = hash;
    document.getElementById(hash)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [data]);
  const [showCompose, setShowCompose] = useState(false);

  const [checkedAt,setCheckedAt]=useState(()=>Date.now());
  const now=Math.max(checkedAt,dataUpdatedAt);
  useEffect(()=>{
    const next=(data??[]).reduce((soonest,a)=>{
      if(!a.active)return soonest;
      for(const value of [a.publishAt,a.expiresAt]){
        const at=value?Date.parse(value):0;
        if(at>now&&at<soonest)soonest=at;
      }
      return soonest;
    },Infinity);
    const timer=Number.isFinite(next)?window.setTimeout(()=>setCheckedAt(Date.now()),Math.min(Math.max(0,next-Date.now())+20,2_147_000_000)):undefined;
    const sync=()=>setCheckedAt(Date.now());
    document.addEventListener("visibilitychange",sync);
    return()=>{if(timer!==undefined)window.clearTimeout(timer);document.removeEventListener("visibilitychange",sync);};
  },[data,now]);

  const past = (data ?? []).filter((a) => !a.active || (!!a.expiresAt && new Date(a.expiresAt).getTime() <= now));
  const scheduled = (data ?? []).filter((a) => a.active && new Date(a.publishAt).getTime() > now && (!a.expiresAt || new Date(a.expiresAt).getTime() > now));
  const published = (data ?? []).filter((a) => a.active && new Date(a.publishAt).getTime() <= now && (!a.expiresAt || new Date(a.expiresAt).getTime() > now));
  const homeCandidates=published.filter(a=>a.featureOnHome);
  const previewFeed=useRef<HTMLDivElement>(null);
  const [visiblePreview,setVisiblePreview]=useState<string>();
  const [previewsPaused,setPreviewsPaused]=useState(false);
  const previewIds=JSON.stringify(published.filter(post=>post.hasVideo).map(post=>post.id));
  useEffect(()=>{
    setVisiblePreview(undefined);
    const root=previewFeed.current;
    if(!root||previewsPaused||typeof IntersectionObserver==="undefined")return;
    const motion=window.matchMedia("(prefers-reduced-motion: reduce)");
    const network=(navigator as Navigator&{connection?:EventTarget&{saveData?:boolean;effectiveType?:string}}).connection;
    const visibility=new Map<Element,number>();
    const update=()=>{
      if(motion.matches||document.visibilityState!=="visible"||network?.saveData||["slow-2g","2g"].includes(network?.effectiveType??"")){
        setVisiblePreview(undefined);return;
      }
      const active=[...visibility].filter(([,ratio])=>ratio>=.6).sort(([,a],[,b])=>b-a)[0]?.[0];
      setVisiblePreview(active?.getAttribute("data-news-preview-id")??undefined);
    };
    const observer=new IntersectionObserver(entries=>{
      for(const entry of entries)visibility.set(entry.target,entry.isIntersecting?entry.intersectionRatio:0);
      update();
    },{threshold:[0,.6,1]});
    root.querySelectorAll("[data-news-preview-id]").forEach(target=>observer.observe(target));
    motion.addEventListener("change",update);
    network?.addEventListener("change",update);
    document.addEventListener("visibilitychange",update);
    return()=>{observer.disconnect();motion.removeEventListener("change",update);network?.removeEventListener("change",update);document.removeEventListener("visibilitychange",update);};
  },[previewIds,previewsPaused,profile?.key]);
  const visibleCount=isManager ? (data?.length ?? 0) : published.length;
  const unread = published.filter((a) => !a.isRead);
  const read = published.filter((a) => a.isRead);

  return (
    <div>
      <PageHeader
        title="Company News"
        description="Company news, notices and updates in one place."
        action={
          isManager && (
            <Button disabled={showCompose} onClick={() => setShowCompose(true)}>
              <Plus />
              New announcement
            </Button>
          )
        }
      />

      {isManager && !!data && !isError && !isPaused && <div className="mb-4 rounded-lg border bg-muted/35 px-4 py-3">
        <p className="text-sm font-semibold">{homeCandidates.length===0?"No active posts are eligible for Home":`${homeCandidates.length} active ${homeCandidates.length===1?"post is":"posts are"} eligible for Home`}</p>
        <p className="mt-1 text-xs text-muted-foreground">Home shows up to four posts for each audience, with urgent posts first. Expired and retracted posts don’t appear there.</p>
      </div>}
      {(isError || isPaused) && <div className="mb-4 rounded-lg border px-4 py-3 text-sm" role="alert">
        {isPaused?"Company News is offline.":"Couldn’t refresh Company News."} {visibleCount>0?"Showing the last loaded posts.":""}{" "}
        <button type="button" className="underline" disabled={isPaused} onClick={()=>void refetch()}>Retry</button>
      </div>}

      {isManager && showCompose && <ComposeForm key={profile.key} onDone={() => setShowCompose(false)} />}

      {isLoading && (
        <div className="grid gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full" />
          ))}
        </div>
      )}

      {!isLoading && !isError && !isPaused && data!==undefined && visibleCount===0 && (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
            <Megaphone className="size-8" />
            <p>No company news right now.</p>
          </CardContent>
        </Card>
      )}

      {previewIds!=="[]"&&<button type="button" className="mb-3 text-xs font-semibold text-primary underline underline-offset-2"
        aria-pressed={previewsPaused} onClick={()=>setPreviewsPaused(value=>!value)}>
        {previewsPaused?"Resume video previews":"Pause video previews"}
      </button>}
      {(unread.length>0||read.length>0)&&(
        <div ref={previewFeed} key={JSON.stringify([profile?.key,profile?.role,profile?.active])} className="grid gap-3">
          {/* Keep each open story mounted when its read status moves it to Archive. */}
          {[
            ...(unread.length?[<h2 key="unread-heading" className="font-semibold text-sm text-muted-foreground">Unread</h2>]:[]),
            ...unread.map(a=><AnnouncementCard key={a.id} announcement={a} isManager={isManager} now={now} autoVideo={!previewsPaused&&visiblePreview===a.id} onManualVideo={()=>setPreviewsPaused(true)}/>),
            ...(read.length?[<h2 key="archive-heading" className={`${unread.length?"mt-3 ":""}font-semibold text-sm text-muted-foreground`}>Archive</h2>]:[]),
            ...read.map(a=><AnnouncementCard key={a.id} announcement={a} isManager={isManager} now={now} autoVideo={!previewsPaused&&visiblePreview===a.id} onManualVideo={()=>setPreviewsPaused(true)}/>),
          ]}
        </div>
      )}

      {isManager && scheduled.length > 0 && (
        <div className="mt-6 grid gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-muted-foreground"><CalendarClock className="size-4" /> Scheduled</h2>
          {scheduled.map((a) => <AnnouncementCard key={a.id} announcement={a} isManager now={now} />)}
        </div>
      )}
      {isManager && past.length > 0 && (
        <div className="mt-6 grid gap-3">
          <h2 className="text-sm font-semibold text-muted-foreground">Past updates</h2>
          {past.map((a) => <AnnouncementCard key={a.id} announcement={a} isManager now={now} />)}
        </div>
      )}
    </div>
  );
}


