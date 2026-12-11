"use client";

import { useEffect, useState } from "react";
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, Newspaper, Play } from "lucide-react";
import type { EmblaCarouselType } from "embla-carousel";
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

function NewsSlide({ post, renderReader }: { post: FeaturedArticle; renderReader?: Reader }) {
  const date = dateFormat.format(new Date(post.publishedAt));
  const [imageFailed, fail] = useState(false);
  return (
    <Dialog>
      <DialogTrigger asChild>
        <button type="button" aria-label={"Read " + post.headline}
          className="group grid w-full h-full overflow-hidden rounded-[24px] border border-border/80 bg-card text-left shadow-sm outline-none hover:border-primary/45 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:grid-cols-[1.1fr_1fr]">
          <div className="relative flex aspect-[1.8] min-h-[150px] items-center justify-center overflow-hidden bg-primary/10 text-primary sm:aspect-auto">
            {post.artwork ? <img src={post.artwork.thumbnail} alt={post.artwork.alt} loading="lazy" decoding="async" className="absolute inset-0 size-full object-cover" />
              : <Newspaper className="size-14 stroke-1" aria-hidden="true" />}
            {(post.video||post.hasVideo) && <span className="absolute bottom-3 left-3 inline-flex items-center gap-1.5 rounded-full bg-background px-2.5 py-1.5 text-xs font-semibold text-foreground"><Play className="size-3" /> Video</span>}
          </div>
          <div className="relative flex min-w-0 flex-col justify-center gap-2.5 px-4 py-4 sm:px-7 sm:py-6">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
              <span className={post.urgent ? "font-semibold text-destructive" : "font-semibold text-primary"}>{post.category}</span>
              <span aria-hidden="true" className="text-muted-foreground">·</span>
              <time dateTime={post.publishedAt} className="text-muted-foreground">{date} GMT</time>
            </div>
            <h3 className="text-balance break-words pr-8 text-lg font-semibold leading-tight tracking-[-.02em] sm:text-2xl">{post.headline}</h3>
            <p className="line-clamp-2 max-w-[48ch] break-words text-sm leading-relaxed text-muted-foreground">{post.summary}</p>
            <span className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
              Read story <ArrowUpRight className="size-4 motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5" aria-hidden="true" />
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

export function CompanyNewsFeature({ posts, renderReader }: { posts: readonly FeaturedArticle[]; renderReader?: Reader }) {
  const [api, setApi] = useState<EmblaCarouselType>();
  const [active, setActive] = useState(0);
  useEffect(() => {
    if (!api) return;
    const sync = () => setActive(api.selectedScrollSnap());
    sync();
    api.on("select", sync).on("reInit", sync);
    return () => { api.off("select", sync).off("reInit", sync); };
  }, [api]);
  if (posts.length === 0) return null;
  return (
    <section aria-labelledby="featured-company-news" className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="featured-company-news" className="text-base font-semibold tracking-tight">Company News</h2>
        <a href="/dashboard/announcements" className="text-xs font-medium text-muted-foreground hover:text-primary hover:underline">View all</a>
      </div>
      {posts.length === 1 ? <NewsSlide key={posts[0].id} post={posts[0]} renderReader={renderReader} /> : <>
        <Carousel opts={{align:"start",containScroll:"trimSnaps",loop:false}} setApi={setApi} aria-label="Featured company news">
          <CarouselContent className="-ml-3">{posts.map((post) => <CarouselItem key={post.id} className="basis-[90%] pl-3 sm:basis-[95%]">
            <NewsSlide post={post} renderReader={renderReader}/>
          </CarouselItem>)}</CarouselContent>
        </Carousel>
        <div className="flex items-center justify-center gap-1.5" aria-label="News slides">
          <button type="button" aria-label="Previous story" disabled={!api || active===0} onClick={()=>api?.scrollPrev()} className="grid size-9 place-items-center disabled:opacity-35"><ChevronLeft className="size-4"/></button>
          {posts.map((post,i)=><button type="button" key={post.id} aria-label={"Go to story "+(i+1)} aria-current={i===active?"true":undefined}
            onClick={()=>api?.scrollTo(i)} className="grid h-9 min-w-8 place-items-center rounded focus-visible:ring-2 focus-visible:ring-ring">
            <span className={i===active?"h-1.5 w-5 rounded-full bg-primary":"size-1.5 rounded-full bg-muted-foreground/40"} aria-hidden="true" />
          </button>)}
          <button type="button" aria-label="Next story" disabled={!api || active>=posts.length-1} onClick={()=>api?.scrollNext()} className="grid size-9 place-items-center disabled:opacity-35"><ChevronRight className="size-4"/></button>
        </div>
      </>}
    </section>
  );
}
