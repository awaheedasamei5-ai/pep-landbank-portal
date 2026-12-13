"use client";

import { useEffect, useRef, useState } from "react";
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
          className={"group grid w-full h-full overflow-hidden rounded-[20px] border border-border/80 bg-gradient-to-br from-primary/10 via-card to-card text-left shadow-sm outline-none motion-safe:transition-[background-color,border-color,box-shadow] motion-safe:duration-300 hover:border-primary/45 hover:shadow-md focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring "+desktop}>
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
            {(post.video||post.hasVideo) && <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground shadow-sm"><Play className="size-3" aria-hidden="true"/> Video · open for sound</span>}
          </div>
          <div data-news-copy className="relative flex min-w-0 flex-col justify-center gap-2 px-4 py-3 sm:px-6 sm:py-4">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className={post.urgent ? "font-semibold text-destructive" : "font-semibold text-primary"}>{post.category}</span>
              <span aria-hidden="true" className="text-muted-foreground">·</span>
              <time dateTime={post.publishedAt} className="text-muted-foreground">{date} GMT</time>
            </div>
            <h3 className="text-balance break-words pr-8 text-base font-semibold leading-tight tracking-[-.02em] sm:text-xl">{post.headline}</h3>
            <p className="line-clamp-2 max-w-[48ch] break-words text-sm leading-relaxed text-muted-foreground">{post.summary}</p>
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

export function CompanyNewsFeature({ posts, renderReader, compact }: { compact?:boolean; posts: readonly FeaturedArticle[]; renderReader?: Reader }) {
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
      data-vision-news={compact||undefined} className="min-w-0 space-y-3 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-500"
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
      {posts.length === 1 ? <NewsSlide compact={compact} key={posts[0].id} post={posts[0]} renderReader={renderReader} preview={animate} onOpen={open=>setOpenedId(open?posts[0].id:undefined)}/> : <>
        <Carousel opts={{align:"start",containScroll:"trimSnaps",loop:false}} setApi={setApi} aria-label="Featured company news">
          <CarouselContent className="-ml-3">{posts.map((post,i) => <CarouselItem key={post.id} className="basis-[90%] pl-3 sm:basis-[95%]">
            <NewsSlide compact={compact} post={post} renderReader={renderReader} preview={animate&&active===i} onOpen={open=>setOpenedId(open?post.id:undefined)}/>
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
