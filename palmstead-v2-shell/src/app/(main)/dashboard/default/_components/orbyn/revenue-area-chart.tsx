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

export function RevenueAreaChart({ points, showPrior, vision=false, animate=false }: { points:{period:string; revenue:number; prior?:number}[]; showPrior:boolean; vision?:boolean; animate?:boolean }) {
  const id=useId().replace(/[^a-zA-Z0-9_-]/g,"");
  const primary=`orbynRevenue${id}`, previous=`orbynPrior${id}`;
  const wavePrimary=`visionStroke${id}`, wavePrior=`visionPriorStroke${id}`;
  const wave=vision&&animate;
  const color1=vision?"var(--vision-sales-blue, var(--chart-1))":"var(--chart-1)";
  const color2=vision?"var(--vision-sales-cyan, var(--chart-2))":"var(--chart-2)";
  const palette=vision?{revenue:{label:"Latest 12 months",color:color1},prior:{label:"Same months last year",color:color2}}:config;
  return (
    <ChartContainer config={palette} className="aspect-auto h-[280px] w-full">
      <AreaChart data={points} margin={{ left: 4, right: 8, top: 8 }}>
        <defs>
          <linearGradient id={primary} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color1} stopOpacity={vision ? 0.72 : 0.35} />
            <stop offset="100%" stopColor={color1} stopOpacity={0.02} />
          </linearGradient>
          <linearGradient id={previous} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color2} stopOpacity={vision ? 0.34 : 0.3} />
            <stop offset="100%" stopColor={color2} stopOpacity={0.02} />
          </linearGradient>
          {wave && [
            { id: wavePrimary, color: color1, duration: "5.4s" },
            ...(showPrior ? [{ id: wavePrior, color: color2, duration: "6.7s" }] : []),
          ].map(series => (
            <linearGradient key={series.id} id={series.id} x1="0" y1="0" x2="1" y2="0" data-sales-wave>
              <stop offset="0%" stopColor={series.color} />
              <stop offset="37%" stopColor={series.color} />
              <stop offset="50%" stopColor="#e7f5ff" />
              <stop offset="63%" stopColor={series.color} />
              <stop offset="100%" stopColor={series.color} />
              <animateTransform attributeName="gradientTransform" type="translate" values="-1 0; 1 0" dur={series.duration} repeatCount="indefinite" />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid vertical={false} strokeDasharray="3 3" stroke={vision?"var(--vision-sales-grid, var(--border))":undefined} />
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
          <span key="label" className="mr-2 text-muted-foreground">{name==="prior"?palette.prior.label:palette.revenue.label}</span>,
          <strong key="value">{homeCedi(Number(value))}</strong>,
        ]} />} />
        {showPrior && <Area
          dataKey="prior"
          type="monotone"
          fill={`url(#${previous})`}
          stroke={wave ? `url(#${wavePrior})` : color2}
          strokeWidth={2}
          isAnimationActive={animate}
          animationDuration={900}
          animationEasing="ease-out"
        />}
        <Area
          dataKey="revenue"
          type="monotone"
          fill={`url(#${primary})`}
          stroke={wave ? `url(#${wavePrimary})` : color1}
          strokeWidth={2}
          isAnimationActive={animate}
          animationDuration={900}
          animationEasing="ease-out"
        />
      </AreaChart>
    </ChartContainer>
  );
}
