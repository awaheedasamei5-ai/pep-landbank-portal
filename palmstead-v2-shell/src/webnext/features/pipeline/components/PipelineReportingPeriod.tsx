"use client";
import { CalendarDays } from "lucide-react";
import { EngagementPeriodFilterBar } from "../../../shared/ui/EngagementPeriodFilterBar";
import { periodToRange, type PeriodFilter } from "../../../shared/lib/engagementPeriod";
import { fmtLongDate } from "../../../shared/lib/format";

export function PipelineReportingPeriod({filter,onChange,dates,cohort,setCohort}:{
  filter:PeriodFilter;onChange:(next:PeriodFilter)=>void;dates:string[];cohort:boolean;setCohort:(active:boolean)=>void;
}) {
  const range=periodToRange(filter);
  return <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 px-4 py-3">
    <div className="min-w-0">
      <p className="text-sm font-semibold">Reporting period</p>
      <p className="break-words text-xs text-muted-foreground">{fmtLongDate(range.from)} to {fmtLongDate(range.to)}</p>
    </div>
    <div className="flex max-w-full flex-wrap items-center gap-2">
      <EngagementPeriodFilterBar filter={filter} onChange={onChange} activityDates={dates} showGranularityTabs={false}/>
      <button type="button" onClick={()=>onChange(filter.granularity==="custom"
        ? {...filter,granularity:"month"}
        : {...filter,granularity:"custom",from:range.from,to:range.to})}
        className="inline-flex min-h-10 items-center gap-2 rounded-lg border bg-card px-3 text-sm font-medium hover:bg-muted">
        <CalendarDays size={15} aria-hidden="true"/>{filter.granularity==="custom"?"Month or year":"Custom dates"}
      </button>
      <label className="flex min-h-10 items-center gap-2 text-xs font-medium">
        <input type="checkbox" checked={cohort} onChange={event=>setCohort(event.target.checked)}/>
        Limit balances to leads added in period
      </label>
    </div>
  </div>;
}
