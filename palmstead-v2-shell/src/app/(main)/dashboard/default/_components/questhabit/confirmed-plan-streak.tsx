"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useQuery } from "@tanstack/react-query";
import { Flame } from "lucide-react";

import { requireSupabase } from "@/lib/supabase.client";


export const confirmedPlanStreakKey = (staffKey: string, day: string) => ["staff-confirmed-plan-streak", staffKey, day] as const;

type PlanStreak = { run: number; start: string | null; latest: string | null };

function isDay(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value + "T00:00:00Z"))
    && new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
}

export function parseConfirmedPlanStreak(value: unknown, day: string): PlanStreak {
  if (!value || typeof value !== "object") throw new Error("Could not verify the plan streak.");
  const dto = value as Record<string, unknown>;
  const { run_count, run_start, last_confirmed, window_start } = dto;
  if (!isDay(day) || dto.day !== day || !isDay(window_start) || window_start > day ||
    Date.parse(day) - Date.parse(window_start) > 59 * 86_400_000 || typeof run_count !== "number" ||
    !Number.isInteger(run_count) || run_count < 0 || run_count > 60) throw new Error("Could not verify the plan streak.");
  if (run_count === 0 && run_start === null && last_confirmed === null) {
    return { run: 0, start: null, latest: null };
  }
  if (run_count > 0 && isDay(run_start) && isDay(last_confirmed) && window_start <= run_start &&
    run_start <= last_confirmed && last_confirmed <= day &&
    run_count <= 1 + (Date.parse(last_confirmed) - Date.parse(run_start)) / 86_400_000) {
    return { run: run_count, start: run_start, latest: last_confirmed };
  }
  throw new Error("Could not verify the plan streak.");
}

function formatDay(day: string) {
  return new Intl.DateTimeFormat("en-GH", { day: "numeric", month: "short", timeZone: "Africa/Accra" })
    .format(new Date(day + "T00:00:00Z"));
}

export function ConfirmedPlanStreak({ staffKey, day }: { staffKey: string; day: string }) {
  const query = useQuery({
    queryKey: confirmedPlanStreakKey(staffKey, day),
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireSupabase().rpc("read_staff_confirmed_plan_streak").abortSignal(signal);
      if (error) throw error;
      return parseConfirmedPlanStreak(data, day);
    },
  });
  const view = query.isSuccess && !query.isPaused ? query.data : undefined;
  return (
    <div className="min-w-0 border-t border-border/60 pt-1"><Popover>
      <PopoverTrigger className="flex min-h-9 max-w-full items-center gap-1.5 rounded-sm text-xs font-medium text-amber-900 hover:underline focus-visible:outline-2 dark:text-amber-200">
        <Flame size={14} aria-hidden="true" className="shrink-0"/><span className="min-w-0 truncate">Plan streak</span>
        {view&&view.run>0&&<span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 font-semibold tabular-nums dark:bg-amber-950">{view.run}d</span>}
      </PopoverTrigger>
      <PopoverContent align="start" className="max-w-[calc(100vw-2rem)] gap-1 p-3 text-xs text-muted-foreground motion-reduce:animate-none" aria-label="Confirmed plan streak details">
        <p className="font-semibold text-foreground">Confirmed plan streak</p>
        {view&&view.run>0&&view.start&&view.latest?
          <p>{view.run} workdays in latest verified run · {formatDay(view.start)} to {formatDay(view.latest)}</p>:
          query.isError||query.isPaused?<p role="status">Couldn’t verify the streak. <button className="underline" type="button" onClick={()=>void query.refetch()}>Retry streak</button></p>:
          <p>{view?"Submit an eligible workday plan to start.":"Checking confirmed plans…"}</p>}
        <p>Tracks submitted plans, not completed work. Weekends, recorded holidays and approved leave are skipped.</p>
      </PopoverContent>
    </Popover></div>
  );
}
