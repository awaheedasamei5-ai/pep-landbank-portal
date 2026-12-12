"use client";

import { useQuery } from "@tanstack/react-query";
import { Flame } from "lucide-react";

import { requireSupabase } from "@/lib/supabase.client";

import { EmberCompanionPreview } from "./ember-companion-preview";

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
    <section className="card qh-plan-streak mt-3" aria-labelledby="confirmed-plan-streak-title">
      <div className="profile-row">
        <span className="big-avatar" aria-hidden="true"><Flame className="green" size={22} /></span>
        <div className="min-w-0">
          <p className="eyebrow">My consistency</p>
          <h3 id="confirmed-plan-streak-title">Confirmed plan streak</h3>
        </div>
      </div>
      {view ? view.run > 0 && view.start && view.latest ? (
        <>
          <p className="text-sm"><strong>{view.run} {view.run === 1 ? "workday" : "workdays"}</strong> in your latest verified run</p>
          <p className="muted text-xs">
            {view.start === view.latest ? formatDay(view.latest) : `${formatDay(view.start)} to ${formatDay(view.latest)}`} · Ghana time
          </p>
        </>
      ) : <p className="muted text-sm">Submit an eligible workday plan to start your record.</p>
      : query.isError || query.isPaused ? (
        <p role="status" className="muted text-xs">Could not verify your streak.{" "}
          <button type="button" className="qh-inline" onClick={() => void query.refetch()}>Retry streak</button>
        </p>
      ) : <p role="status" className="muted text-xs">Checking your confirmed plans…</p>}
      <p className="muted text-xs">Recorded holidays, weekends and approved leave are skipped. This tracks plan submissions, not task completion or points.</p>
      <EmberCompanionPreview />
    </section>
  );
}
