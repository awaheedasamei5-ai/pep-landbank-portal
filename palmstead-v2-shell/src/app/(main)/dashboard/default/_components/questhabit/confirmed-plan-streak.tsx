"use client";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";
import { Flame, Meh } from "lucide-react";
import satisfaction from "../vision/vision-home-layout.module.css";
import { Switch } from "@/components/ui/switch";
import { operationDaySummary, type OperationDay } from "./operation-streak-state";
import { operationWeekKey, readOperationWeek } from "./operation-week";
import { readStaffPlanReceiptPreview, staffPlanReceiptKey } from "./staff-plan-preview";
import { PlanCompletionDetails } from "./plan-completion-details";
import card from "./plan-streak.module.css";
import quest from "@/components/operation-streak/quest-prod.module.css";
import { QuestProgressFill } from "@/components/operation-streak/quest-progress-fill";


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


function insideGhanaWorkHours(day: string) {
  const now = new Date(), hours = now.getUTCHours(), weekday = now.getUTCDay();
  return now.toISOString().slice(0,10) === day && hours >= 8 && hours < 17 && weekday >= 1 && weekday <= 5;
}

export function OperationStreak({ staffKey, day, today, unavailable }: { staffKey: string; day: string; today?: OperationDay; unavailable: boolean }) {
  const [mode, setMode] = useState<"day" | "week">("day");
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [insideWorkday,setInsideWorkday] = useState(()=>insideGhanaWorkHours(day));
  const summary = operationDaySummary(today);
  const needsEmptyDayStatus = mode === "day" && summary?.total === 0;
  useEffect(()=>{
    if(!needsEmptyDayStatus)return;
    const sync=()=>setInsideWorkday(insideGhanaWorkHours(day));
    sync();
    const timer=window.setInterval(sync,60_000);
    window.addEventListener("focus",sync);
    return ()=>{window.clearInterval(timer);window.removeEventListener("focus",sync);};
  },[day,needsEmptyDayStatus]);
  // The existing preview tells us whether plans are required without asking for leave detail.
  // No active badge on an empty day before hours, a closure, or when eligibility is unknown.
  const planningDay = useQuery({
    queryKey:staffPlanReceiptKey(staffKey,day),
    enabled:needsEmptyDayStatus && insideWorkday,
    staleTime:60_000,
    retry:false,
    queryFn:({signal})=>readStaffPlanReceiptPreview(day,signal),
  });
  const needsPlan = needsEmptyDayStatus && insideWorkday && planningDay.isSuccess && !planningDay.isPaused &&
    (planningDay.data.status==="no_tasks" || planningDay.data.status==="after_cutoff");
  const weekQuery = useQuery({
    queryKey: operationWeekKey(staffKey,day),
    enabled: mode === "week",
    retry:false,
    queryFn:({signal})=>readOperationWeek(requireSupabase(),staffKey,day,signal),
  });
  const query = useQuery({
    queryKey: confirmedPlanStreakKey(staffKey, day),
    enabled: mode === "week" && detailsOpen,
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireSupabase().rpc("read_staff_confirmed_plan_streak").abortSignal(signal);
      if (error) throw error;
      return parseConfirmedPlanStreak(data, day);
    },
  });
  const view = query.isSuccess && !query.isPaused ? query.data : undefined;
  const arcId = useId();
  const [inView, setInView] = useState(false);
  const region = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!region.current || typeof IntersectionObserver !== "function") return;
    const observer = new IntersectionObserver(([item]) => {
      setInView(item.isIntersecting && document.visibilityState === "visible");
    }, { threshold: 0.3 });
    const watch = () => {
      setInView(false);
      observer.disconnect();
      if (region.current && document.visibilityState === "visible") observer.observe(region.current);
    };
    watch();
    document.addEventListener("visibilitychange", watch);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", watch);
    };
  }, []);
  const weekly = mode === "week";
  const week = weekQuery.isSuccess && !weekQuery.isPaused ? weekQuery.data : undefined;
  const failure = weekly ? weekQuery.isError || weekQuery.isPaused : unavailable || (Boolean(today) && !summary);
  const arc = weekly ? (week ? 68 * week.closedDays / 5 : 0)
    : (summary?.total ? 68 * summary.done / summary.total : 0);
  const redesigned = process.env.NEXT_PUBLIC_OPERATION_STREAK_REDESIGN === "true";
  const dailyCount = !weekly && !failure && summary && summary.total > 0 ? summary : undefined;
  const weeklyCount = weekly && !failure ? week : undefined;
  const showMeter = Boolean(dailyCount || weeklyCount);
  const complete = !failure && !weekly && Boolean(summary?.complete);
  const message = failure ? (weekly ? "Week unavailable" : "Tasks unavailable")
    : weekly ? (!week ? "Checking the week…" : week.closedDays >= 3 ? "Strong work this week." : week.closedDays ? "Nice progress. Keep going." : "One task at a time.")
      : (!summary ? "Checking tasks…" : complete ? "All scheduled tasks closed" : !summary.total ? (needsPlan ? "Plan your day" : "No tasks scheduled")
        : !summary.throughFive && summary.scheduledMinutes < 540 && summary.total <= 2
          ? summary.total === 1 ? "Add another task" : "Plan the rest of your day"
          : !summary.done ? "You’ve got this." : "Nice progress. Keep going.");
  const dayTiming = summary && summary.total > 0 && !complete
    ? summary.unfinishedTiming ? "Some times need checking" : summary.latestEnd ? `${summary.scheduledMinutes} min scheduled · Ends ${summary.latestEnd}` : undefined
    : undefined;


  return (
    <section ref={region} aria-label="Operation Streak" className={redesigned ? `${card.panel} ${quest.nightStars} ${card.rewardPanel}` : card.panel} data-visible={inView || undefined}>
      {!redesigned && <TooltipProvider delayDuration={250}>
        <Tooltip>
          <TooltipTrigger asChild>
            <Switch size="sm" aria-label="Weekly view" checked={weekly}
              className={card.periodSwitch} onCheckedChange={value=>setMode(value?"week":"day")} />
          </TooltipTrigger>
          <TooltipContent sideOffset={6}>{weekly?"Switch to Day":"Switch to Week"}</TooltipContent>
        </Tooltip>
      </TooltipProvider>}
      <Popover open={detailsOpen} onOpenChange={setDetailsOpen}>
        <PopoverTrigger aria-label="Operation Streak details" className={redesigned ? card.rewardTrigger : card.trigger}>
          {redesigned ? <span className={card.rewardTitle}><Flame size={14} aria-hidden="true" /> Operation Streak</span> : <span className={card.ring} aria-hidden="true">
            <svg viewBox="0 0 170 170" focusable="false">
              <defs>
                <linearGradient id={arcId} x1="0" x2="1" y1="0" y2="1" gradientUnits="objectBoundingBox">
                  <stop offset="0%" stopColor={complete?"#3bd2a0":"#84b9ff"} />
                  <stop offset="52%" stopColor={complete?"#15a57b":"#477dff"} />
                  <stop offset="100%" stopColor={complete?"#087358":"#704cf4"} />
                </linearGradient>
              </defs>
              <circle className={card.track} cx="85" cy="85" r="72" pathLength="100" strokeDasharray="68 100" />
              <circle className={card.arc} cx="85" cy="85" r="72" pathLength="100" stroke={`url(#${arcId})`}
                data-complete={complete || undefined} strokeDasharray={`${failure ? 0 : arc} 100`} strokeOpacity={arc && !failure ? 1 : 0}/>
            </svg>
            {complete ? <span className={card.centerCheck} data-expression="complete"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" pathLength={1} fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" /></svg></span> :
              <span className={`${satisfaction.gaugeGlyph} ${card.centerFace}`} data-face="neutral" data-testid="streak-face"><Meh size={42}/></span>}
          </span>}
        </PopoverTrigger>
        <div className={redesigned ? card.rewardReadout : card.readout} role="status">
          <strong>{weekly ? week && !failure ? `${week.closedDays}/5 weekdays` : "Weekly streak" :
            summary && summary.total > 0 && !failure ? `${summary.done}/${summary.total} tasks done` : "Daily streak"}</strong>
          {redesigned && showMeter && (
            <span className={card.rewardMeter} aria-hidden="true">
              <QuestProgressFill percent={dailyCount ? 100 * dailyCount.done / dailyCount.total : weeklyCount ? 20 * weeklyCount.closedDays : 0} />
            </span>
          )}
          <span>{weekly && week && !failure ? "With tasks closed" : message}</span>
        </div>
        <PopoverContent align="end" className="max-w-[calc(100vw-2rem)] gap-1 p-3 text-xs text-muted-foreground motion-reduce:animate-none" aria-label="Operation Streak details">
          {weekly ? <>
            <p className="font-semibold text-foreground">Week to date</p>
            {week && <p>{[0,6].includes(new Date(day+"T00:00:00Z").getUTCDay()) ? "Week ended" : `Weekday ${week.weekdaysElapsed} of 5`}</p>}
            {week ? <ul>{week.days.map(entry=><li key={entry.day}>{formatDay(entry.day)}: {entry.state==="ahead" ? "Upcoming" : entry.state==="closed" ? "Scheduled tasks closed" : entry.scheduled ? "Tasks still open" : "No tasks scheduled"}</li>)}</ul>
              : failure ? <p>Couldn’t check this week. <button className="underline" type="button" onClick={()=>void weekQuery.refetch()}>Retry week</button></p> : <p>Checking this week…</p>}
            <p>This shows current saved task statuses, not a certified streak. Days without any schedule don’t count as misses.</p>
            {week && <p>{message}</p>}
            <p className="font-semibold text-foreground">Confirmed plan receipts</p>
            {view&&view.run>0&&view.start&&view.latest ?
              <p>{view.run} workdays in latest confirmed plan run · {formatDay(view.start)} to {formatDay(view.latest)}</p> :
              query.isError||query.isPaused ? <p>Plan history unavailable.</p> : <p>{view ? "No confirmed plans yet." : "Checking plan receipts…"}</p>}
          </> : <>
            <p className="font-semibold text-foreground">Today’s Operations tasks</p>
            <p>The check appears when all scheduled tasks are marked done. Schedule times are in Ghana time, from 8:00 a.m. to 5:00 p.m.</p>
            {dayTiming && <p>{dayTiming}</p>}
            {summary?.unfinishedTiming && <p>Some task times are missing or outside the workday.</p>}
            {detailsOpen && process.env.NEXT_PUBLIC_OPERATION_COMPLETION_PILOT === "true" && (
              <PlanCompletionDetails staffKey={staffKey} day={day} />
            )}
          </>}
        </PopoverContent>
      </Popover>
      {redesigned && (
        <div className={card.rewardPeriod} role="group" aria-label="Streak period">
          <button type="button" aria-pressed={!weekly} onClick={() => setMode("day")}>Day</button>
          <button type="button" aria-pressed={weekly} onClick={() => setMode("week")}>Week</button>
        </div>
      )}
    </section>
  );
}

