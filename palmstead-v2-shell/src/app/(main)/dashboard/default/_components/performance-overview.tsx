"use client";

import { Area, AreaChart, CartesianGrid, XAxis } from "recharts";

import { type ChartConfig, ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { ghs } from "@/lib/palmstead/format";
import { useOverviewCollections } from "@/lib/palmstead/use-manager-overview";

import { homeMonthLabel } from "@/lib/palmstead/home-reporting-period";

const chartConfig = {
  collected: { label: "Collected", color: "#f15b39" },
} satisfies ChartConfig;

export function PerformanceOverview() {
  const { data, isLoading, isError, isPaused, period, refetch, isFetching } = useOverviewCollections();
  const trend = isError || isPaused ? undefined : data;
  const chartData = (trend ?? []).map((point) => ({ ...point, label: homeMonthLabel(point.month, true) }));
  const currentMonth = trend?.find((point) => point.month === period)?.collected;
  const prevMonth = trend?.at(-2)?.collected;
  const delta = currentMonth === undefined || prevMonth === undefined ? 0 : currentMonth - prevMonth;
  const hasCollections = Boolean(trend?.some(({ collected }) => collected !== 0));

  return (
    <section className="flex min-w-0 flex-col gap-2" aria-label="Approved collections trend">
      <div className="grid min-w-0 gap-1 border-b border-border pb-3">
        <h2 className="text-sm font-semibold">Collected this month · {homeMonthLabel(period)}</h2>
        <span className="max-w-full break-words font-heading text-[clamp(1.35rem,3vw,2.05rem)] leading-tight font-semibold tabular-nums">{isLoading ? "Loading…" : currentMonth === undefined ? "Unavailable" : ghs(currentMonth)}</span>
      </div>
      {delta !== 0 && !isLoading && !isError && <p className="text-xs text-muted-foreground">{delta > 0 ? "▲" : "▼"} {ghs(Math.abs(delta))} vs last month</p>}
      {isLoading ? <div className="h-32 w-full rounded-md bg-muted/35 sm:h-36 lg:h-28" aria-hidden="true" /> : !trend ? <div className="flex min-h-28 flex-wrap items-center gap-3 text-sm" role="status">
          <p>Collections could not be verified.</p>
          <button type="button" className="text-primary underline underline-offset-4" disabled={isFetching || isPaused} onClick={() => void refetch()}>Retry</button>
        </div> : !hasCollections ? <p className="flex min-h-28 items-center text-sm text-muted-foreground">No approved payments in the last six months.</p> : <ChartContainer config={chartConfig} className="aspect-auto h-40 w-full sm:h-48">
          <AreaChart data={chartData} margin={{ top: 5, right: 0, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="fillCollected" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="var(--color-collected)" stopOpacity={0.36} />
                <stop offset="95%" stopColor="var(--color-collected)" stopOpacity={0.04} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} strokeOpacity={0.35} />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={5} fontSize={10} />
            <ChartTooltip
              cursor={false}
              content={
                <ChartTooltipContent className="w-40" indicator="line" formatter={(value) => ghs(value as number)} />
              }
            />
            <Area
              dataKey="collected"
              type="monotone"
              fill="url(#fillCollected)"
              stroke="var(--color-collected)"
              strokeWidth={1.5}
              dot={false}
              fillOpacity={1}
              isAnimationActive={false}
            />
          </AreaChart>
        </ChartContainer>}
      <p className="text-xs text-muted-foreground">Approved payments · six months · Ghana time</p>
    </section>
  );
}

