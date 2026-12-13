"use client";

import { useMemo } from 'react';
import { CalendarDays, ChevronRight } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { Lead } from '../../../types/domain';
import { fmtLongDate } from '../../../shared/lib/format';
import { periodToRange, type PeriodFilter } from '../../../shared/lib/engagementPeriod';
import { EngagementPeriodFilterBar } from '../../../shared/ui/EngagementPeriodFilterBar';
import { useStaffDirectory } from '../../memos/hooks/useMemos';
import { formatPipelineAmount } from '../lib/pipelineOverviewPresentation';
import { STAGE_FUNNEL_LABELS } from '../lib/pipelineListLogic';
import { summarizePipelineAnalytics, type PipelineOutcome } from '../lib/pipelineAnalyticsSummary';

const count = (value: number) => value.toLocaleString('en-GH');
const percent = new Intl.NumberFormat('en-GH', { style: 'percent', maximumFractionDigits: 1 });
const paidRate = (row: PipelineOutcome) => row.recorded ? percent.format(row.fullyPaid / row.recorded) : '—';
const cedis = (value: number) => Number.isFinite(value) ? `GH₵ ${formatPipelineAmount(value)}` : 'Unavailable';
const stageLabels: Record<string, string> = { ...STAGE_FUNNEL_LABELS, unknown: 'Other stage' };
const stageColors: Record<string, string> = {
  '1': 'bg-blue-500', '2A': 'bg-cyan-500', '2B': 'bg-teal-500', '3': 'bg-violet-500', '4': 'bg-emerald-500', Lost: 'bg-rose-500',
};

function StaffOutcomes({ owners }: { owners: ReadonlyMap<string, PipelineOutcome> }) {
  const directory = useStaffDirectory();
  const names = directory.isSuccess && !directory.isPaused
    ? new Map(directory.data.map((person) => [person.key, person.name])) : new Map<string, string>();
  const rows: { key: string; label: string; totals: PipelineOutcome }[] = [];
  const other: PipelineOutcome = { recorded: 0, startedPaying: 0, fullyPaid: 0 };
  for (const [key, totals] of owners) {
    if (key === 'company') { rows.push({ key, label: 'Company Leads', totals }); continue; }
    const label = names.get(key);
    if (label) { rows.push({ key, label, totals }); continue; }
    for (const field of Object.keys(other) as (keyof PipelineOutcome)[]) other[field] += totals[field];
  }
  if (other.recorded) rows.push({ key: 'unlisted-owners', label: 'Other pipeline owners', totals: other });
  rows.sort((a, b) => b.totals.recorded - a.totals.recorded || a.label.localeCompare(b.label));
  return <Card className="min-w-0 gap-4 shadow-none">
    <CardHeader>
      <CardTitle>Staff pipeline outcomes</CardTitle>
      <CardDescription>By current owner, not who originally generated a lead. Company Leads are listed separately.</CardDescription>
    </CardHeader>
    <CardContent>
      {directory.isPending ? <p className="mb-2 text-sm text-muted-foreground" role="status">Loading staff names…</p>
        : (directory.isError || directory.isPaused) && <p className="mb-2 text-sm text-muted-foreground">Staff names are unavailable; totals are still included.</p>}
      {!rows.length ? <p className="text-sm text-muted-foreground">No leads recorded in this period.</p>
        : <div className="divide-y rounded-lg border">
          <div className="hidden grid-cols-[minmax(0,1.5fr)_repeat(4,minmax(0,1fr))] gap-3 px-3 py-2 text-right text-xs font-medium text-muted-foreground sm:grid" aria-hidden="true">
            <span className="text-left">Current owner</span><span>Recorded</span><span>With payment</span><span>Fully paid</span><span>Paid in full rate</span>
          </div>
          <ul className="divide-y">
            {rows.map(({ key, label, totals }) => <li key={key} className="grid gap-2 px-3 py-3 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,4fr)] sm:items-center sm:gap-3">
              <span className="break-words text-sm font-medium">{label}</span>
              <dl className="grid grid-cols-2 gap-3 text-sm tabular-nums sm:grid-cols-4 sm:text-right">
                {[
                  ['Recorded', count(totals.recorded)], ['With payment', count(totals.startedPaying)],
                  ['Fully paid', count(totals.fullyPaid)], ['Paid in full rate', paidRate(totals)],
                ].map(([name, value]) => <div key={name} className="min-w-0">
                  <dt className="text-xs text-muted-foreground sm:sr-only">{name}</dt><dd>{value}</dd>
                </div>)}
              </dl>
            </li>)}
          </ul>
        </div>}
    </CardContent>
  </Card>;
}

export function PipelineAnalyticsSummary({ leads, filter, setFilter, isMaster, unavailable, onRetry }: {
  leads: Lead[] | undefined; filter: PeriodFilter; setFilter: (filter: PeriodFilter) => void; isMaster: boolean;
  unavailable: boolean; onRetry: () => void;
}) {
  const range = useMemo(() => periodToRange(filter), [filter]);
  const ready = !unavailable && leads !== undefined;
  const summary = useMemo(() => ready ? summarizePipelineAnalytics(leads ?? [], range) : null, [leads, range, ready]);
  const dates = useMemo(() => [...(leads ?? []).map((lead) => lead.date), range.from].filter((date) => /^\d{4}-\d{2}-\d{2}/.test(date)), [leads, range.from]);
  const highest = Math.max(1, ...(summary?.points ?? []).map((point) => point.count));
  const cards = [
    ['Leads recorded', summary && count(summary.recorded), 'border-blue-500/25 bg-blue-500/5'],
    ['With a recorded payment', summary && count(summary.startedPaying), 'border-teal-500/25 bg-teal-500/5'],
    ['Fully paid', summary && count(summary.fullyPaid), 'border-emerald-500/25 bg-emerald-500/5'],
    ['Paid in full rate', summary && paidRate(summary), 'border-violet-500/25 bg-violet-500/5'],
  ];
  return <section aria-labelledby="pipeline-leads-analytics" className="min-w-0 space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted/30 px-4 py-3">
      <div>
        <h2 id="pipeline-leads-analytics" className="font-semibold">Lead generation and outcomes</h2>
        <p className="text-xs text-muted-foreground">{fmtLongDate(range.from)} to {fmtLongDate(range.to)}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Lead reporting dates">
        <EngagementPeriodFilterBar filter={filter} onChange={setFilter} activityDates={dates} showGranularityTabs={false} />
        <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-lg border bg-card px-3 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => setFilter(filter.granularity === 'custom'
            ? { ...filter, granularity: 'month' }
            : { ...filter, granularity: 'custom', ...range })}>
          <CalendarDays className="size-4" aria-hidden="true" />
          {filter.granularity === 'custom' ? 'Month or year' : 'Custom dates'}
        </button>
      </div>
    </div>

    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-busy={!ready && !unavailable}>
      {cards.map(([label, value, tone]) => <Card key={label} className={`min-w-0 gap-2 py-4 shadow-none ${tone}`}>
        <CardHeader className="px-4"><CardDescription>{label}</CardDescription><CardTitle className="text-2xl tabular-nums">{value ?? '—'}</CardTitle></CardHeader>
      </Card>)}
    </div>
    <p className="text-xs text-muted-foreground">Based on the date added in the active register. Payment and stage outcomes reflect where those same leads stand today, not their status at the end of the period.</p>
    {unavailable ? <p className="text-sm text-muted-foreground" role="status">Lead figures are unavailable. <button type="button" className="min-h-10 text-primary dark:text-ring underline" onClick={onRetry}>Retry</button></p>
      : !summary ? <p className="text-sm text-muted-foreground" role="status">Loading lead figures…</p> : <>
      {summary.missingDate > 0 && <p className="text-xs text-muted-foreground">{count(summary.missingDate)} {summary.missingDate === 1 ? 'lead has' : 'leads have'} no valid recorded date and could not be included in period totals.</p>}
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card className="min-w-0 gap-4 shadow-none">
          <CardHeader>
            <CardTitle>Leads recorded over time</CardTitle>
            <CardDescription>Current lead value {cedis(summary.value)} · Outstanding {cedis(summary.outstanding)}</CardDescription>
          </CardHeader>
          <CardContent>
            {!summary.recorded ? <p className="text-sm text-muted-foreground">No leads recorded in this period.</p> : <>
              <div className="flex h-28 min-w-0 items-end gap-1.5 border-b pb-1 sm:gap-2" aria-hidden="true">
                {summary.points.map((point) => <div key={point.from} className="min-w-0 flex-1 rounded-t-sm bg-blue-500/85 dark:bg-blue-400/85"
                  style={{ height: point.count === 0 ? '2px' : `${Math.max(3, point.count / highest * 100)}%` }}
                  title={`${point.from} to ${point.to}: ${point.count}`} />)}
              </div>
              <div className="flex justify-between pt-2 text-xs text-muted-foreground" aria-hidden="true">
                <span>{fmtLongDate(range.from)}</span><span>{fmtLongDate(range.to)}</span>
              </div>
              <details className="group mt-3 text-sm">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded text-primary dark:text-ring focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
                  <ChevronRight className="size-4 group-open:rotate-90 motion-safe:transition-transform" aria-hidden="true" /> View exact lead counts
                </summary>
                <ul className="divide-y border-t">
                  {summary.points.map((point) => <li key={point.from} className="flex justify-between gap-2 py-1.5">
                    <span className="text-muted-foreground">{fmtLongDate(point.from)}{point.from !== point.to && ` to ${fmtLongDate(point.to)}`}</span>
                    <span className="font-medium tabular-nums">{count(point.count)}</span>
                  </li>)}
                </ul>
              </details>
            </>}
          </CardContent>
        </Card>
        <Card className="min-w-0 gap-4 shadow-none">
          <CardHeader><CardTitle>Current stages</CardTitle><CardDescription>Where leads recorded in this period stand today.</CardDescription></CardHeader>
          <CardContent>
            <ul className="space-y-2">
              {summary.stages.map((stage) => <li key={stage.key}>
                <div className="flex justify-between gap-3 text-sm"><span>{stageLabels[stage.key]}</span><span className="tabular-nums">{count(stage.count)}</span></div>
                <div className="mt-1 h-1.5 rounded-full bg-muted" aria-hidden="true"><div className={`h-full rounded-full ${stageColors[stage.key] ?? 'bg-slate-500'}`}
                  style={{ width: `${summary.recorded ? stage.count / summary.recorded * 100 : 0}%` }} /></div>
              </li>)}
            </ul>
          </CardContent>
        </Card>
      </div>
      {isMaster && <StaffOutcomes owners={summary.owners} />}
      <Card className="min-w-0 gap-4 shadow-none">
        <CardHeader><CardTitle>Recorded lead sources</CardTitle><CardDescription>Sources saved on lead records. Missing sources are shown separately.</CardDescription></CardHeader>
        <CardContent>
          {!summary.sources.length ? <p className="text-sm text-muted-foreground">No leads recorded in this period.</p> : <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {summary.sources.map((source) => <li key={source.key} className="flex min-w-0 justify-between gap-3 rounded-lg border px-3 py-2.5 text-sm">
              <span className="min-w-0 break-words">{source.label}</span><span className="font-semibold tabular-nums">{count(source.count)}</span>
            </li>)}
          </ul>}
        </CardContent>
      </Card>
    </>}
  </section>;
}
