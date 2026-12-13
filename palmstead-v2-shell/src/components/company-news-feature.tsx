"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./company-news-feature.module.css";
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Maximize2, Newspaper, Pause, Play } from "lucide-react";
import type { EmblaCarouselType } from "embla-carousel";
import { CompanyNewsInlinePreview } from "@/components/company-news-inline-preview";
import { Carousel, CarouselContent, CarouselItem } from "@/components/ui/carousel";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

export type FeaturedArticle = {
  id: string; headline: string; category: string; publishedAt: string; summary: string; body?: string;
  urgent?: boolean;
  hasVideo?: boolean;
  artwork?: { thumbnail: string; full?: string; alt: string };
  video?: { src: string; poster: string; captions?: string };
};

const dateFormat = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Accra" });

type Reader = (post: FeaturedArticle) => React.ReactNode;

function NewsSlide({post,renderReader,preview,onOpen,compact}:{compact?:boolean;post:FeaturedArticle;renderReader?:Reader;preview:boolean;onOpen:(open:boolean)=>void}) {
  const date = dateFormat.format(new Date(post.publishedAt));
  const [imageFailed, fail] = useState(false);
  const [shape,setShape]=useState<"portrait"|"square"|"landscape">("square");
  const desktop=shape==="portrait"?"sm:grid-cols-[0.62fr_1.38fr]":shape==="landscape"?"sm:grid-cols-[1.12fr_0.88fr]":"sm:grid-cols-[0.85fr_1.15fr]";
  const [previewed,setPreviewed]=useState(false);
  const [playThisVisit,setPlayThisVisit]=useState(false);
  useEffect(()=>{
    if(!preview){setPlayThisVisit(false);return;}
    setPlayThisVisit(current=>current||!previewed);
  },[preview,previewed]);
  return (
    <Dialog onOpenChange={onOpen}>
      <DialogTrigger asChild>
        <button type="button" aria-label={"Read " + post.headline}
          data-news-compact={compact||undefined}
          className={(compact?styles.compactStory+" ":"")+"group grid w-full h-full overflow-hidden rounded-[20px] border border-border/80 bg-gradient-to-br from-primary/10 via-card to-card text-left shadow-sm outline-none motion-safe:transition-[background-color,border-color,box-shadow] motion-safe:duration-300 hover:border-primary/45 hover:shadow-md focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring "+desktop}>
          <div data-news-art className="relative flex h-[clamp(7.5rem,33vw,10rem)] items-center justify-center overflow-hidden bg-gradient-to-br from-primary/25 via-primary/10 to-muted text-primary sm:h-full sm:min-h-[8.75rem]">
            {post.artwork ? <img src={post.artwork.thumbnail} alt={post.artwork.alt} loading="lazy" decoding="async"
                onLoad={event=>{
                  const img=event.currentTarget;
                  const ratio=img.naturalWidth/Math.max(1,img.naturalHeight);
                  setShape(ratio>1.2?"landscape":ratio<.84?"portrait":"square");
                }} className="absolute inset-0 size-full object-cover object-center" />
              : <div className="flex flex-col items-center gap-2 text-muted-foreground" aria-hidden="true">
                  {post.hasVideo ? <Play className="size-10 stroke-1"/> : <Newspaper className="size-12 stroke-1"/>}
                </div>}
            {preview&&playThisVisit&&post.hasVideo&&<CompanyNewsInlinePreview id={post.id} onPlayed={()=>setPreviewed(true)}/>}
            {(post.video||post.hasVideo) && <span className={compact?styles.videoBadge:"absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground shadow-sm"}><Play className="size-3" aria-hidden="true"/> {compact?<span className="sr-only">Video · open for sound</span>:"Video · open for sound"}</span>}
          </div>
          <div data-news-copy className="relative flex min-w-0 flex-col justify-center gap-2 px-4 py-3 sm:px-6 sm:py-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className={post.urgent ? "font-semibold text-destructive" : "font-semibold text-primary"}>{post.category}</span>
              <span aria-hidden="true" className="text-muted-foreground">·</span>
              <time dateTime={post.publishedAt} className="text-muted-foreground">{date} GMT</time>
            </div>
            <h3 className="text-balance break-words pr-8 text-base font-semibold leading-tight tracking-[-.02em] sm:text-xl">{post.headline}</h3>
            {post.summary.trim() && <p className="line-clamp-2 max-w-[48ch] break-words text-sm leading-relaxed text-muted-foreground">{post.summary}</p>}
            <span className="mt-1 inline-flex w-fit items-center gap-1.5 rounded-md bg-primary/10 px-2.5 py-1.5 text-xs font-semibold text-primary">
              {post.artwork?<><Maximize2 className="size-3.5" aria-hidden="true"/> View full artwork</>:<>Open story <ArrowUpRight className="size-3.5" aria-hidden="true"/></>}
            </span>
          </div>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] max-w-[calc(100%-1rem)] overflow-y-auto rounded-[24px] p-0 motion-reduce:!animate-none sm:max-w-3xl">
        <article className="min-w-0">
          <header className="grid gap-2 p-5 pr-12 sm:p-7 sm:pr-12">
            <p className="text-xs font-semibold uppercase tracking-[.12em] text-primary">{post.category}</p>
            <DialogTitle className="break-words text-2xl leading-tight tracking-tight sm:text-3xl">{post.headline}</DialogTitle>
            <DialogDescription>{date} GMT · Company News</DialogDescription>
          </header>
          {post.artwork?.full && !imageFailed && <img
            src={post.artwork.full} alt={post.artwork.alt}
            onError={() => fail(true)} className="mx-auto block max-h-[65dvh] w-full bg-muted object-contain" />}
          {imageFailed && <p className="px-5 py-2 text-sm text-muted-foreground">The artwork couldn’t load. The full notice is below.</p>}
          {post.video && <video controls playsInline preload="none" poster={post.video.poster} className="mx-auto block max-h-[55dvh] w-full bg-black">
            <source src={post.video.src} type="video/mp4" />
            {post.video.captions && <track kind="captions" src={post.video.captions} srcLang="en" label="English" />}
          </video>}
          <div className="grid gap-3 px-5 py-5 sm:px-7 sm:py-7">
            {renderReader ? renderReader(post) : <p className="max-w-[65ch] whitespace-pre-wrap break-words text-[15px] leading-relaxed sm:text-base">{post.body}</p>}
            <a href="/dashboard/announcements" className="inline-flex w-fit items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
              All Company News <ArrowDownRight className="size-4" aria-hidden="true" />
            </a>
          </div>
        </article>
      </DialogContent>
    </Dialog>
  );
}

type NewsFeatureProps = { motionPaused?:boolean; compact?: boolean; posts: readonly FeaturedArticle[]; renderReader?: Reader };
const COMPACT_ROTATION_MS = 3_000;
const COMPACT_VIDEO_ROTATION_MS = 6_500; // Five seconds of playback plus time to load the private video.

function CompactCompanyNews({posts,renderReader,motionPaused}: NewsFeatureProps) {
  const section=useRef<HTMLElement>(null);
  const [active,setActive]=useState(0);
  const [transition,setTransition]=useState(0);
  const [direction,setDirection]=useState<"next"|"previous">("next");
  const [visible,setVisible]=useState(false);
  const [canAnimate,setCanAnimate]=useState(false);
  const [paused,setPaused]=useState(false);
  const [hovered,setHovered]=useState(false);
  const [focused,setFocused]=useState(false);
  const [touching,setTouching]=useState(false);
  const [openedId,setOpenedId]=useState<string>();
  const touch=useRef<{x:number;y:number} | null>(null);
  const suppressTap=useRef(0);
  const count=posts.length;
  const index=count?active%count:0;
  const present=count>0;
  const rotationDelay=posts[index]?.hasVideo?COMPACT_VIDEO_ROTATION_MS:COMPACT_ROTATION_MS;
  const opened=posts.some(post=>post.id===openedId);
  const preview=visible&&canAnimate&&!motionPaused&&!paused&&!opened&&!focused&&!hovered&&!touching;
  const rotating=preview&&count>1;

  useEffect(()=>{
    const preference=window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection=(navigator as Navigator&{connection?:EventTarget&{saveData?:boolean;effectiveType?:string}}).connection;
    const sync=()=>setCanAnimate(!preference.matches&&document.visibilityState==="visible"&&!connection?.saveData&&!["slow-2g","2g"].includes(connection?.effectiveType??""));
    sync();
    preference.addEventListener("change",sync);
    document.addEventListener("visibilitychange",sync);
    connection?.addEventListener("change",sync);
    return()=>{preference.removeEventListener("change",sync);document.removeEventListener("visibilitychange",sync);connection?.removeEventListener("change",sync);};
  },[]);
  useEffect(()=>{
    const target=section.current;
    if(!present||!target||typeof IntersectionObserver==="undefined")return;
    const observer=new IntersectionObserver(entries=>setVisible(entries.some(entry=>entry.isIntersecting&&entry.intersectionRatio>=.25)),{threshold:[.25]});
    observer.observe(target);
    return()=>observer.disconnect();
  },[present]);
  useEffect(()=>{
    if(!rotating)return;
    const timer=window.setTimeout(()=>{
      setDirection("next");
      setActive(value=>(value+1)%count);
      setTransition(value=>value+1);
    },rotationDelay);
    return()=>window.clearTimeout(timer);
  },[rotating,index,count,rotationDelay]);

  function move(next:number, way:"next"|"previous") {
    if(count<2)return;
    setDirection(way);
    setActive((next+count)%count);
    setTransition(value=>value+1);
  }
  if(!present)return null;
  const windowOfPosts=Array.from({length:Math.min(count,3)},(_,offset)=>posts[(index+offset)%count]);
  return <section ref={section} aria-labelledby="featured-company-news" data-vision-news data-news-rotating={rotating||undefined}
    className={styles.news}
    onPointerEnter={event=>{if(event.pointerType==="mouse")setHovered(true);}} onPointerLeave={()=>setHovered(false)}
    onFocusCapture={event=>{setFocused(true); if(event.target.matches(":focus-visible"))setPaused(true);}}
    onBlurCapture={event=>{if(!event.currentTarget.contains(event.relatedTarget))setFocused(false);}}>
    <div className={styles.newsHeader}>
      <div className={styles.heading}><h2 id="featured-company-news">Company News</h2></div>
      <div className={styles.newsActions}>
        {canAnimate&&(count>1||posts.some(post=>post.hasVideo))&&<button type="button" className={styles.control} aria-pressed={paused}
          aria-label={paused?"Resume previews":"Pause previews"} title={paused?"Resume previews":"Pause previews"}
          onClick={()=>setPaused(value=>!value)}>{paused?<Play size={15} aria-hidden="true"/>:<Pause size={15} aria-hidden="true"/>}</button>}
        <a href="/dashboard/announcements" className={styles.viewAll}>View all <ArrowUpRight size={14} aria-hidden="true"/></a>
      </div>
    </div>
    <div role="region" aria-roledescription="carousel" aria-label="Featured company news" className={styles.compactViewport}
      onTouchStart={event=>{const first=event.touches[0];touch.current=first?{x:first.clientX,y:first.clientY}:null;setTouching(true);}}
      onTouchCancel={()=>{touch.current=null;setTouching(false);}}
      onTouchEnd={event=>{
        const origin=touch.current, end=event.changedTouches[0];touch.current=null;setTouching(false);
        if(!origin||!end||count<2)return;
        const dx=end.clientX-origin.x, dy=end.clientY-origin.y;
        if(Math.abs(dx)<45||Math.abs(dx)<=Math.abs(dy)*1.4)return;
        suppressTap.current=Date.now()+350;
        move(index+(dx<0?1:-1),dx<0?"next":"previous");
      }}
      onClickCapture={event=>{if(Date.now()<suppressTap.current){event.preventDefault();event.stopPropagation();}}}
      onKeyDown={event=>{
        if(opened||count<2||!event.currentTarget.contains(event.target as Node))return;
        if(event.key==="ArrowLeft"||event.key==="ArrowRight"){
          event.preventDefault();
          const next=event.key==="ArrowRight";
          move(index+(next?1:-1),next?"next":"previous");
        }
      }}>
      <div className={styles.compactRail} data-card-count={windowOfPosts.length} data-news-motion={transition&&canAnimate&&!motionPaused?transition%2?"a":"b":undefined} data-news-direction={direction}>
        {windowOfPosts.map((post,offset)=><div className={styles.compactFrame} key={post.id} data-tone={(index+offset)%3} role="group" aria-roledescription="slide" aria-label={String((index+offset)%count+1)+" of "+count}>
          <NewsSlide post={post} compact renderReader={renderReader} preview={preview&&offset===0} onOpen={open=>setOpenedId(open?post.id:undefined)}/>
        </div>)}
      </div>
    </div>
    {count>1&&<div className={styles.newsPosition} aria-label="News slides">
      <button type="button" className={styles.control} aria-label="Previous story" onClick={()=>move(index-1,"previous")}><ChevronLeft size={16} aria-hidden="true"/></button>
      <div className={styles.dots}>
        {posts.map((post,position)=><button type="button" className={styles.dot} key={post.id} aria-label={"Go to story "+(position+1)}
          aria-current={position===index?"true":undefined} onClick={()=>{if(position!==index)move(position,position>index?"next":"previous");}}><span aria-hidden="true"/></button>)}
      </div>
      <button type="button" className={styles.control} aria-label="Next story" onClick={()=>move(index+1,"next")}><ChevronRight size={16} aria-hidden="true"/></button>
    </div>}
  </section>;
}

function StandardCompanyNewsFeature({ posts, renderReader }: NewsFeatureProps) {
  const [api, setApi] = useState<EmblaCarouselType>();
  const [active, setActive] = useState(0);
  const [visibility,setVisibility]=useState(false);
  const [automaticAllowed,setAutomaticAllowed]=useState(false);
  const [reduced,setReduced]=useState(true);
  const [paused,setPaused]=useState(false);
  const [interacting,setInteracting]=useState(false);
  const [openedId,setOpenedId]=useState<string>();
  const section=useRef<HTMLElement>(null);
  const present=posts.length>0;
  useEffect(()=>{
    const motion=window.matchMedia("(prefers-reduced-motion: reduce)");
    const connection=(navigator as Navigator&{connection?:EventTarget&{saveData?:boolean;effectiveType?:string}}).connection;
    const sync=()=>{
      setReduced(motion.matches);
      setAutomaticAllowed(!motion.matches&&document.visibilityState==="visible"&&!connection?.saveData&&!["slow-2g","2g"].includes(connection?.effectiveType??""));
    };
    sync();
    motion.addEventListener("change",sync);
    document.addEventListener("visibilitychange",sync);
    connection?.addEventListener("change",sync);
    return()=>{motion.removeEventListener("change",sync);document.removeEventListener("visibilitychange",sync);connection?.removeEventListener("change",sync);};
  },[]);
  useEffect(()=>{
    const target=section.current;
    if(!present||!target||typeof IntersectionObserver==="undefined")return;
    const observer=new IntersectionObserver(entries=>setVisibility(entries.some(e=>e.isIntersecting&&e.intersectionRatio>=.25)),{threshold:[.25]});
    observer.observe(target);
    return()=>observer.disconnect();
  },[present]);
  const opened=posts.some(post=>post.id===openedId);
  const animate=visibility&&automaticAllowed&&!paused&&!opened;
  const rotating=animate&&!interacting&&posts.length>1;
  const activePost=posts[posts.length===1?0:active];
  useEffect(()=>{
    if(!api||!rotating)return;
    const timer=window.setTimeout(()=>{if(api.canScrollNext())api.scrollNext();else api.scrollTo(0);},activePost?.hasVideo?14_000:7_000);
    return()=>window.clearTimeout(timer);
  },[api,activePost?.id,activePost?.hasVideo,rotating]);
  useEffect(() => {
    if (!api) return;
    const sync = () => setActive(api.selectedScrollSnap());
    sync();
    api.on("select", sync).on("reInit", sync);
    return () => { api.off("select", sync).off("reInit", sync); };
  }, [api]);
  if (posts.length === 0) return null;
  return (
    <section ref={section} aria-labelledby="featured-company-news"
      className="min-w-0 space-y-3 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-500"
      onPointerMove={event=>{if(event.pointerType==="mouse")setInteracting(true);}}
      onPointerLeave={()=>setInteracting(false)}
      onFocus={e=>{if(e.target.matches(":focus-visible"))setPaused(true);}}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="featured-company-news" className="text-base font-semibold tracking-tight">Company News</h2>
        <div className="flex items-center gap-3">
          {automaticAllowed&&(posts.length>1||posts.some(post=>post.hasVideo))&&<button type="button" aria-pressed={paused}
            className="inline-flex min-h-9 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
            onClick={()=>setPaused(v=>!v)}>{paused?<Play className="size-3.5" aria-hidden="true"/>:<Pause className="size-3.5" aria-hidden="true"/>}{paused?"Resume previews":"Pause previews"}</button>}
          <a href="/dashboard/announcements" className="text-xs font-medium text-muted-foreground hover:text-primary hover:underline">View all</a>
        </div>
      </div>
      {posts.length === 1 ? <NewsSlide key={posts[0].id} post={posts[0]} renderReader={renderReader} preview={animate} onOpen={open=>setOpenedId(open?posts[0].id:undefined)}/> : <>
        <Carousel opts={{align:"start",containScroll:"trimSnaps",loop:false}} setApi={setApi} aria-label="Featured company news">
          <CarouselContent className="-ml-3">{posts.map((post,i) => <CarouselItem key={post.id} className="basis-[90%] pl-3 sm:basis-[95%]">
            <NewsSlide post={post} renderReader={renderReader} preview={animate&&active===i} onOpen={open=>setOpenedId(open?post.id:undefined)}/>
          </CarouselItem>)}</CarouselContent>
        </Carousel>
        <div className="flex items-center justify-center gap-1.5" aria-label="News slides">
          <button type="button" aria-label="Previous story" disabled={!api || active===0} onClick={()=>api?.scrollPrev(reduced)} className="grid size-9 place-items-center disabled:opacity-35"><ChevronLeft className="size-4"/></button>
          {posts.map((post,i)=><button type="button" key={post.id} aria-label={"Go to story "+(i+1)} aria-current={i===active?"true":undefined}
            onClick={()=>api?.scrollTo(i,reduced)} className="grid h-9 min-w-8 place-items-center rounded focus-visible:ring-2 focus-visible:ring-ring">
            <span className={"motion-safe:transition-[width,background-color] motion-safe:duration-300 "+(i===active?"h-1.5 w-5 rounded-full bg-primary":"size-1.5 rounded-full bg-muted-foreground/40")} aria-hidden="true" />
          </button>)}
          <button type="button" aria-label="Next story" disabled={!api || active>=posts.length-1} onClick={()=>api?.scrollNext(reduced)} className="grid size-9 place-items-center disabled:opacity-35"><ChevronRight className="size-4"/></button>
        </div>
      </>}
    </section>
  );
}


export function CompanyNewsFeature(props: NewsFeatureProps) {
  return props.compact ? <CompactCompanyNews {...props}/> : <StandardCompanyNewsFeature {...props}/>;
}
