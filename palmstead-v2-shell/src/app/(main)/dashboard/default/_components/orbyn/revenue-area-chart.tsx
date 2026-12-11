"use client";

import { useId } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/ui/chart";
import { homeCedi } from "../home-currency";

const config = {
  revenue: { label: "Approved collections", color: "var(--chart-1)" },
  prior: { label: "Previous period", color: "var(--chart-2)" },
} satisfies ChartConfig;

export function RevenueAreaChart({ points, showPrior }: { points:{period:string; revenue:number; prior?:number}[]; showPrior:boolean }) {
  const id=useId().replace(/[^a-zA-Z0-9_-]/g,"");
  const primary=`orbynRevenue${id}`, previous=`orbynPrior${id}`;
  return (
    <ChartContainer config={config} className="aspect-auto h-[280px] w-full">
      <AreaChart data={points} margin={{ left: 4, right: 8, top: 8 }}>
        <defs>
          <linearGradient id={primary} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.35} />
            <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id={previous} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--chart-2)" stopOpacity={0.3} />
            <stop offset="100%" stopColor="var(--chart-2)" stopOpacity={0.02} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" />
        <XAxis
          dataKey="period"
          tickLine={false}
          axisLine={false}
          tickMargin={10}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={44}
          tickFormatter={(v:number) => new Intl.NumberFormat("en-GH",{notation:"compact",maximumFractionDigits:1}).format(v)}
        />
        <ChartTooltip cursor={false} content={<ChartTooltipContent indicator="dot" formatter={(value,name)=>[
          <span key="label" className="mr-2 text-muted-foreground">{name==="prior"?"Previous period":"Approved collections"}</span>,
          <strong key="value">{homeCedi(Number(value))}</strong>,
        ]} />} />
        {showPrior && <Area
          dataKey="prior"
          type="monotone"
          fill={`url(#${previous})`}
          stroke="var(--chart-2)"
          strokeWidth={2}
          isAnimationActive={false}
        />}
        <Area
          dataKey="revenue"
          type="monotone"
          fill={`url(#${primary})`}
          stroke="var(--chart-1)"
          strokeWidth={2}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}
