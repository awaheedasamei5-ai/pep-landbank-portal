import type { Lead } from '../../../types/domain';
import type { DateRange } from '../../../shared/lib/engagementPeriod';
import { summarizeRegisterBalances } from '../../../shared/lib/scopedEngagementRead';

type AnalyticsLead = Pick<Lead, 'agent' | 'date' | 'stage' | 'leadSource' | 'amtPaid' | 'grandTotal'>;
export type PipelineOutcome = {
  recorded: number; startedPaying: number; fullyPaid: number;
};
const stages = ['1', '2A', '2B', '3', '4', 'Lost'] as const;

function dateOnly(value: string | null | undefined): string | undefined {
  const iso = value?.slice(0, 10);
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return;
  const date = new Date(iso + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : undefined;
}

function newOutcome(): PipelineOutcome {
  return { recorded: 0, startedPaying: 0, fullyPaid: 0 };
}

function addLead(outcome: PipelineOutcome, lead: AnalyticsLead) {
  const value = Number.isFinite(lead.grandTotal) && lead.grandTotal > 0 ? lead.grandTotal : 0;
  const paid = Number.isFinite(lead.amtPaid) && lead.amtPaid > 0 ? lead.amtPaid : 0;
  outcome.recorded++;
  outcome.startedPaying += paid > 0 ? 1 : 0;
  outcome.fullyPaid += value > 0 && paid >= value ? 1 : 0;
}

export function summarizePipelineAnalytics(leads: readonly AnalyticsLead[], range: DateRange) {
  const summary = newOutcome();
  const owners = new Map<string, PipelineOutcome>();
  const stageCounts = new Map<string, number>(stages.map((stage) => [stage, 0]));
  const sourceCounts = new Map<string, { label: string; count: number }>();
  const dayCounts = new Map<string, number>();
  const included: AnalyticsLead[] = [];
  let missingDate = 0;
  for (const lead of leads) {
    const date = dateOnly(lead.date);
    if (!date) { missingDate++; continue; }
    if (date < range.from || date > range.to) continue;
    included.push(lead);
    addLead(summary, lead);
    const owner = owners.get(lead.agent) ?? newOutcome();
    addLead(owner, lead);
    owners.set(lead.agent, owner);
    const stage = stageCounts.has(lead.stage) ? lead.stage : 'unknown';
    stageCounts.set(stage, (stageCounts.get(stage) ?? 0) + 1);
    const source = lead.leadSource?.trim() || '';
    const key = source.toLowerCase();
    const entry = sourceCounts.get(key) ?? { label: source || 'Not recorded', count: 0 };
    entry.count++;
    sourceCounts.set(key, entry);
    dayCounts.set(date, (dayCounts.get(date) ?? 0) + 1);
  }

  // Compact, chronological intervals; cap the number of columns even for a
  // multi-year custom range. The exact interval is exposed alongside each count.
  const start = Date.parse(range.from + 'T00:00:00Z');
  const end = Date.parse(range.to + 'T00:00:00Z');
  const oneDay = 86400000;
  const days = Math.round((end - start) / oneDay) + 1;
  const interval = Math.ceil(days / 14);
  const points: { from: string; to: string; count: number }[] = [];
  if (days > 0 && Number.isFinite(days)) {
    for (let offset = 0; offset < days; offset += interval) {
      const from = new Date(start + offset * oneDay).toISOString().slice(0, 10);
      const to = new Date(start + Math.min(days - 1, offset + interval - 1) * oneDay).toISOString().slice(0, 10);
      points.push({ from, to, count: 0 });
    }
    for (const [date, count] of dayCounts) {
      const index = Math.floor((Date.parse(date + 'T00:00:00Z') - start) / (interval * oneDay));
      if (points[index]) points[index].count += count;
    }
  }
  const balances = summarizeRegisterBalances(included);
  return {
    ...summary,
    value: balances.pipelineValue,
    outstanding: balances.outstanding,
    missingDate,
    owners,
    stages: [...stageCounts].map(([key, count]) => ({ key, count })),
    sources: [...sourceCounts.entries()].sort((a, b) => b[1].count - a[1].count || a[1].label.localeCompare(b[1].label))
      .map(([key, source]) => ({ key, ...source })),
    points,
  };
}
