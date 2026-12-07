"use client";

import { useId } from "react";
import { ChartNoAxesColumnIncreasing, ChevronRight, TrendingUp } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { BucketPoint } from "../../../shared/lib/engagementPeriod";
import { fmtLongDate } from "../../../shared/lib/format";
import type { EvidenceStatus } from "./PipelineEngagement";

function formatCount(count: number) {
  return count.toLocaleString("en-GH");
}

function exactDate(point: BucketPoint) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(point.key)) {
    return `${point.label.startsWith("Wk") ? "Week of " : ""}${fmtLongDate(point.key)}`;
  }
  return point.label;
}

function MonthlyColumns({ title, periods }: { title: string; periods: readonly BucketPoint[] }) {
  const peak = Math.max(1, ...periods.map(point => point.count));
  return <div role="img" aria-label={`${title}. ${periods.map(point => `${point.label}: ${formatCount(point.count)}`).join(", ")}.`}>
    {/* Six at a time on phone; all twelve fit on wide displays. Both rows use the same scale. */}
    <ol aria-hidden="true" className="grid list-none grid-cols-6 gap-x-1 gap-y-2 sm:grid-cols-12">
      {periods.map(point => <li key={point.key} className="min-w-0 text-center">
        <div className="flex h-[5.5rem] min-w-0 flex-col items-center justify-end gap-0.5 border-b px-px pb-0.5 sm:h-28">
          <span className="max-w-full break-all text-[10px] font-semibold leading-none tabular-nums">{formatCount(point.count)}</span>
          <span className={`w-3/5 max-w-7 shrink-0 rounded-t-[3px] ${point.count ? "bg-teal-600 dark:bg-teal-400" : "bg-muted-foreground/35"}`}
            style={{ height: point.count ? `${Math.max(4, point.count / peak * 66)}%` : "2px" }} />
        </div>
        <span className="block pt-1.5 text-[11px] font-medium text-muted-foreground">{point.label}</span>
      </li>)}
    </ol>
  </div>;
}

function SelectedTimeline({ title, periods }: { title: string; periods: readonly BucketPoint[] }) {
  const fillId = useId();
  const width = 560;
  const yTop = 16;
  const yBaseline = 112;
  const peak = Math.max(1, ...periods.map(point => point.count));
  const points = periods.map((point, index) => ({
    x: periods.length === 1 ? width / 2 : 8 + 544 * index / (periods.length - 1),
    y: yBaseline - (yBaseline - yTop) * point.count / peak,
    ...point,
  }));
  const line = points.map(point => `${point.x},${point.y}`).join(" ");
  const steps = Math.min(4, Math.max(0, periods.length - 1));
  const axis = steps === 0 ? points : Array.from({ length: steps + 1 }, (_, i) =>
    points[Math.round(i * (points.length - 1) / steps)]);
  const total = periods.reduce((sum, point) => sum + point.count, 0);

  return <div role="img" aria-label={`${title}: ${formatCount(total)} ${total === 1 ? "call" : "calls"}. Exact counts by date or period are below.`}>
    <div aria-hidden="true" className="rounded-lg border bg-blue-500/5 px-2 pt-1.5">
      <svg viewBox={`0 0 ${width} 118`} preserveAspectRatio="none" className="h-28 w-full text-blue-600 dark:text-blue-400" aria-hidden="true">
        <defs><linearGradient id={fillId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="currentColor" stopOpacity=".28" />
          <stop offset="100%" stopColor="currentColor" stopOpacity=".03" />
        </linearGradient></defs>
        {[16, 48, 80, 112].map(y => <line key={y} x1="8" x2="552" y1={y} y2={y} stroke="var(--border)" strokeDasharray={y === 112 ? undefined : "4 4"} />)}
        {points.length > 1 && <polygon points={`8,${yBaseline} ${line} 552,${yBaseline}`} fill={`url(#${fillId})`} />}
        {points.length > 1 && <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />}
        {points.filter(point => point.count > 0).map(point => <line key={point.key} x1={point.x} x2={point.x} y1={point.y} y2={point.y} stroke="currentColor"
          strokeWidth="6" strokeLinecap="round" vectorEffect="non-scaling-stroke" />)}
      </svg>
      <div className={`flex gap-1 pb-2 text-[10px] font-medium text-muted-foreground sm:text-xs ${axis.length === 1 ? "justify-center" : "justify-between"}`}>
        {axis.map(point => <span key={point.key} className="min-w-0 break-words">{point.label}</span>)}
      </div>
    </div>
  </div>;
}

function ExactCounts({ title, periods, annual }: { title: string; periods: readonly BucketPoint[]; annual: boolean }) {
  return <details className="group mt-2 text-xs text-muted-foreground">
    <summary className="flex min-h-10 w-fit cursor-pointer list-none items-center gap-1 rounded underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
      <ChevronRight className="size-3.5 motion-safe:transition-transform group-open:rotate-90" aria-hidden="true" />
      View exact call counts
    </summary>
    <table aria-label={`${title}: exact call counts`} className="w-full border-collapse text-left">
      <thead className="border-y">
        <tr><th scope="col" className="py-1.5 pr-2 font-medium">{annual ? "Month" : "Date / period"}</th><th scope="col" className="py-1.5 text-right font-medium">Calls</th></tr>
      </thead>
      <tbody>
        {periods.map(point => <tr key={point.key} className="border-b">
          <th scope="row" className="py-1.5 pr-2 font-normal">{annual ? point.label : exactDate(point)}</th>
          <td className="py-1.5 text-right font-medium tabular-nums text-foreground">{formatCount(point.count)}</td>
        </tr>)}
      </tbody>
    </table>
  </details>;
}

export function PipelineCallTrend({ title, period, periods, status, annual = false }: {
  title: string; period?: string; periods: readonly BucketPoint[]; status: EvidenceStatus; annual?: boolean;
}) {
  const Icon = annual ? ChartNoAxesColumnIncreasing : TrendingUp;
  return <Card className="min-w-0 gap-3 shadow-none">
    <CardHeader className="px-4 sm:px-6">
      <CardTitle className="flex items-center gap-2 text-sm font-semibold"><Icon className={`size-4 shrink-0 ${annual ? "text-teal-600 dark:text-teal-400" : "text-blue-600 dark:text-blue-400"}`} aria-hidden="true" />{title}</CardTitle>
      {period && <CardDescription className="break-words text-xs">{period}</CardDescription>}
    </CardHeader>
    <CardContent className="min-w-0 px-4 sm:px-6">
      {status !== "ready" ? <p role="status" className="grid min-h-28 place-items-center text-center text-sm text-muted-foreground">
        {status === "loading" ? "Loading call activity…" : "Call activity unavailable"}
      </p> : <>
        {annual ? <MonthlyColumns title={title} periods={periods} />
          : periods.some(point => point.count > 0) ? <SelectedTimeline title={title} periods={periods} />
          : <p className="flex min-h-28 items-center justify-center rounded-lg border border-dashed bg-muted/30 px-3 text-center text-sm text-muted-foreground">No calls logged in this period.</p>}
        {periods.length > 0 && <ExactCounts title={title} periods={periods} annual={annual} />}
      </>}
    </CardContent>
  </Card>;
}
