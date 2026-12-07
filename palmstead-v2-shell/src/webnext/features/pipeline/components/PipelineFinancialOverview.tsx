import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import Link from '@/app/(main)/dashboard/_components/portal-route-link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { PipelineKpis } from '../lib/pipelineListLogic';
import { collectionCoverage, formatPipelineAmount } from '../lib/pipelineOverviewPresentation';

// Metric card arrangement adapted from OrbynAdmin Real Estate (6c2796f, MIT).
// Unlike the demo, this uses the current scoped register, not sample metrics.
interface PipelineFinancialOverviewProps {
  kpis: PipelineKpis | null;
  siteVisits: number | null;
  loading: boolean;
  scopeLabel?: string;
  periodControl?: ReactNode;
  visitsHref?: string;
  visitsLabel?: string;
  highPriorityHref?: string;
  allocationReadyHref?: string;
  cohort?: boolean;
}

export function PipelineFinancialOverview({ kpis, siteVisits, loading, scopeLabel, periodControl, visitsHref, visitsLabel, highPriorityHref, allocationReadyHref, cohort }: PipelineFinancialOverviewProps) {
  const coverage = kpis ? collectionCoverage(kpis.collected, kpis.pipelineValue) : null;
  const metrics = [
    { label: 'Pipeline value', amount: kpis?.pipelineValue, note: 'Value of leads in this pipeline', tone: 'border-blue-500/25 bg-blue-500/5' },
    { label: 'Paid on lead records', amount: kpis?.collected, note: coverage ? `${coverage.label} of pipeline value` : 'Payment amounts recorded on leads', tone: 'border-emerald-500/25 bg-emerald-500/5' },
    { label: 'Outstanding', amount: kpis?.outstanding, note: 'Remaining balance', tone: 'border-amber-500/25 bg-amber-500/5' },
    { label: 'Fully paid', amount: kpis?.fullyPaid, note: 'Clients who paid in full', count: true, tone: 'border-violet-500/25 bg-violet-500/5' },
  ];
  const overviewTitle = periodControl ? 'Pipeline financial overview' : 'Pipeline snapshot';
  const signals = [
    { label: visitsLabel ?? (visitsHref ? 'Attended site visits' : 'Site visits'), value: siteVisits, href: visitsHref },
    { label: 'High priority', value: kpis?.highPriority, href: highPriorityHref },
    { label: 'Allocation ready', value: kpis?.allocationReady, href: allocationReadyHref },
  ];
  return <section aria-label={overviewTitle} aria-busy={loading} className="min-w-0 space-y-3">
    <div>
      <h2 className="text-lg font-semibold tracking-tight">{overviewTitle}</h2>
      <p className="text-sm text-muted-foreground">{scopeLabel && <>{scopeLabel} · </>}{loading ? 'Loading figures…' : kpis ? cohort ? 'Current balances for leads added in the selected period' : periodControl ? 'Current balances for all leads in this pipeline' : 'Current pipeline totals' : 'Figures unavailable'}</p>
    </div>
    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {metrics.map(({ label, amount, note, tone, count }) => <Card key={label} className={`min-w-0 gap-2 shadow-none ${tone}`}>
        <CardHeader><CardDescription>{label}</CardDescription><CardTitle className="break-words text-xl font-semibold tracking-tight tabular-nums">
          {amount == null ? '—' : count ? amount.toLocaleString('en-GH') : <><span className="text-xs font-medium text-muted-foreground">GH₵</span>{' '}{formatPipelineAmount(amount)}</>}
        </CardTitle></CardHeader>
        <CardContent className="text-xs text-muted-foreground">{note}</CardContent>
      </Card>)}
    </div>
    {periodControl}
    <Card className="min-w-0 shadow-none">
      <CardContent>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {signals.map(({ label, value, href }) => <div key={label} className="relative min-w-0 rounded-e border-s ps-3">
            <dt className="break-words text-xs text-muted-foreground">{href && value != null
              ? <Link href={href} aria-label={`${label}: ${value.toLocaleString('en-GH')}, view records`} className="inline-flex min-h-8 items-center gap-1 font-medium text-primary hover:underline after:absolute after:inset-0 after:rounded-e focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary">{label}<ArrowUpRight size={13} aria-hidden="true"/></Link>
              : label}</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">{value == null ? '—' : value.toLocaleString('en-GH')}</dd>
          </div>)}
        </dl>
      </CardContent>
    </Card>
  </section>;
}
