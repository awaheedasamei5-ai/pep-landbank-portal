import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import Link from '@/app/(main)/dashboard/_components/portal-route-link';
import { Card, CardContent } from '@/components/ui/card';
import type { PipelineKpis } from '../lib/pipelineListLogic';
import { collectionCoverage, formatPipelineAmount } from '../lib/pipelineOverviewPresentation';

// The financial cards mirror Home's Orbyn StatCard layout. Pipeline keeps
// its own scoped totals, exact cedi precision and existing drill-downs.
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
    { label: 'Pipeline value', amount: kpis?.pipelineValue, note: 'Value of leads in this pipeline' },
    { label: 'Paid on lead records', amount: kpis?.collected, note: coverage ? `${coverage.label} of pipeline value` : 'Payment amounts recorded on leads' },
    { label: 'Outstanding', amount: kpis?.outstanding, note: 'Remaining balance' },
    { label: 'Fully paid', amount: kpis?.fullyPaid, note: 'Clients who paid in full', count: true },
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
    <div className="grid min-w-0 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {metrics.map(({ label, amount, note, count }) => <Card key={label} className="relative h-full min-w-0">
        <CardContent className="space-y-2.5">
          <p className="text-sm font-medium text-muted-foreground">{label}</p>
          <div className="flex flex-wrap items-end justify-between gap-2">
            <span className="min-w-0 break-words text-[clamp(1.22rem,2.05vw,1.875rem)] font-semibold tracking-tight tabular-nums">
              {amount == null ? '—' : count ? amount.toLocaleString('en-GH') : `GH₵ ${formatPipelineAmount(amount)}`}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{note}</p>
        </CardContent>
      </Card>)}
    </div>
    {periodControl}
    <Card className="min-w-0 shadow-none">
      <CardContent>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">
          {signals.map(({ label, value, href }) => <div key={label} className="relative min-w-0 rounded-e border-s ps-3">
            <dt className="break-words text-xs text-muted-foreground">{href && value != null
              ? <Link href={href} aria-label={`${label}: ${value.toLocaleString('en-GH')}, view records`} className="inline-flex min-h-8 items-center gap-1 font-medium text-primary dark:text-ring hover:underline after:absolute after:inset-0 after:rounded-e focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary dark:focus-visible:outline-ring">{label}<ArrowUpRight size={13} aria-hidden="true"/></Link>
              : label}</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">{value == null ? '—' : value.toLocaleString('en-GH')}</dd>
          </div>)}
        </dl>
      </CardContent>
    </Card>
  </section>;
}
