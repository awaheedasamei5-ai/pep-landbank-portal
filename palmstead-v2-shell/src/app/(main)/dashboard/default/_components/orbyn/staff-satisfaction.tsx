"use client";

import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { MessageSquareHeart } from "lucide-react";
import { Card,CardContent,CardHeader,CardTitle } from "@/components/ui/card";
import { requireSupabase } from "@/lib/supabase.client";
import { bands,categories,displayMonth,parseMeter,staffSatisfactionEnabled } from "@/webnext/features/sve-management/lib/meterSummary";

const Dial=dynamic(()=>import("./satisfaction-dial").then(m=>m.SatisfactionDial),{ssr:false});
const artwork={needs_attention:"needs-attention",mixed:"mixed",positive:"positive"} as const;

export function StaffSatisfaction({ staffKey }: { staffKey: string }) {
  const meter = useQuery({
    queryKey: ["staff-satisfaction-meter", staffKey],
    enabled: staffSatisfactionEnabled,
    retry: false,
    staleTime: 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireSupabase().rpc("read_sve_personal_meter").abortSignal(signal);
      if (error) throw error;
      return parseMeter(data);
    },
  });
  const dialFrame = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const off = meter.isSuccess && meter.data?.status === "off";
  useEffect(() => {
    if (off || visible || !dialFrame.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) { setVisible(true); observer.disconnect(); }
    }, { threshold: 0.65 });
    observer.observe(dialFrame.current);
    return () => observer.disconnect();
  }, [off, visible]);
  const view = meter.isSuccess && !meter.isPaused ? meter.data : null;
  if (!staffSatisfactionEnabled || view?.status === "off") return null;
  const reported=view?.status==="published"?view:undefined;
  const art=reported?artwork[reported.category]:"no-score"; // Fluent Face without mouth; no rating is implied without a selected band.
  const state=reported?categories[reported.category]:
    view?.status==="setup"?"Reporting not enabled":
    view?.status==="collecting"?"No score yet":
    view?.status==="withheld"?"Not enough verified feedback":
    meter.isError||meter.isPaused?"Feedback unavailable":"Checking feedback…";
  return <Card role="region" aria-labelledby="staff-satisfaction-heading" className="min-w-0 gap-1 border-emerald-200 bg-emerald-50/70 py-0 shadow-none dark:border-emerald-800/60 dark:bg-emerald-950/40">
    <CardHeader className="px-3 pt-3 sm:px-4">
      <CardTitle id="staff-satisfaction-heading" className="flex items-center gap-1.5 text-sm leading-tight font-semibold">
        <MessageSquareHeart className="size-4 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
        Customer Satisfaction
      </CardTitle>
    </CardHeader>
    <CardContent className="flex min-w-0 flex-col items-center px-2 pt-1 pb-3 text-center sm:px-3">
      <div ref={dialFrame} className="relative h-[4.7rem] w-full max-w-[10rem]">
        <Dial category={reported?.category} animate={visible} />
        <picture className="absolute inset-x-0 bottom-1 flex justify-center" aria-hidden="true">
          <source media="(prefers-reduced-motion: reduce)" srcSet={"/satisfaction-meter/"+art+"-still.webp"}/>
          {/* biome-ignore lint/performance/noImgElement: static/animated local variants */}
          <img key={art} src={"/satisfaction-meter/"+art+(visible?"-motion.webp":"-still.webp")} width={48} height={48} decoding="async" alt="" className="size-12 object-contain" />
        </picture>
      </div>
      <p className="text-xs leading-tight font-semibold text-emerald-950 dark:text-emerald-50" role="status">{state}</p>
      {reported?<p className="mt-1 text-[11px] leading-tight text-emerald-900/85 dark:text-emerald-100/85">{bands[reported.responseBand]} verified · {displayMonth(reported.month)}</p>:
        meter.isError||meter.isPaused?<button type="button" className="min-h-9 text-xs underline" onClick={()=>void meter.refetch()}>Retry feedback</button>:null}
    </CardContent>
  </Card>;
}
