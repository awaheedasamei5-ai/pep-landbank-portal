import { TrendingUp as IconTrendingUp, TrendingDown as IconTrendingDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "cn";
import Link from "@/app/(main)/dashboard/_components/portal-route-link";

export type HomeStat = {
  label:string; value:string|number; hint:string; href:string; trend?:"up"|"down"; change?:number
};

export function StatCard({ stat }: { stat: HomeStat }) {
  const positive = stat.trend === "up";
  return (
    <Card className="relative h-full min-w-0">
      <CardContent className="space-y-2.5">
        <Link href={stat.href} className="text-sm font-medium text-muted-foreground after:absolute after:inset-0 focus-visible:outline-primary">{stat.label}</Link>
        <div className="flex flex-wrap items-end justify-between gap-2">
          <span className="min-w-0 break-words text-[clamp(1.22rem,2.05vw,1.875rem)] font-semibold tracking-tight tabular-nums">
            {stat.value}
          </span>
          {stat.trend && stat.change != null && <span
            className={cn(
              "flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium",
              positive
                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                : "bg-rose-500/10 text-rose-600 dark:text-rose-400"
            )}
          >
            {positive ? (
              <IconTrendingUp className="size-3.5" />
            ) : (
              <IconTrendingDown className="size-3.5" />
            )}
            {stat.change}%
          </span>}
        </div>
        <p className="text-xs text-muted-foreground">{stat.hint}</p>
      </CardContent>
    </Card>
  );
}
