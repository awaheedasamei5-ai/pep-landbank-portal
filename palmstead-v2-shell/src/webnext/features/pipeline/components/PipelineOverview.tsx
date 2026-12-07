import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { PipelineKpis } from '../lib/pipelineListLogic';
import { collectionCoverage, formatPipelineAmount } from '../lib/pipelineOverviewPresentation';

// Metric card arrangement adapted from OrbynAdmin Real Estate (6c2796f, MIT).
// Unlike the demo, this uses the current scoped register, not sample metrics.
interface PipelineOverviewProps {
  kpis: PipelineKpis | null;
  siteVisits: number | null;
  loading: boolean;
  scopeLabel?: string;
}

export function PipelineOverview({ kpis, siteVisits, loading, scopeLabel }: PipelineOverviewProps) {
  const coverage = kpis ? collectionCoverage(kpis.collected, kpis.pipelineValue) : null;
  const metrics = [
    { label: 'Pipeline value', amount: kpis?.pipelineValue, note: 'Value of leads in this pipeline' },
    { label: 'Paid on lead records', amount: kpis?.collected, note: coverage ? `${coverage.label} of pipeline value` : 'Payment amounts recorded on leads' },
    { label: 'Outstanding', amount: kpis?.outstanding, note: 'Remaining balance' },
  ];
  const signals = [
    { label: 'Fully paid', value: kpis?.fullyPaid },
    { label: 'Site visits', value: siteVisits },
    { label: 'High priority', value: kpis?.highPriority },
    { label: 'Allocation ready', value: kpis?.allocationReady },
  ];
  return <section aria-label="Pipeline snapshot" aria-busy={loading} className="min-w-0 space-y-3">
    <div>
      <h2 className="text-lg font-semibold tracking-tight">Pipeline snapshot</h2>
      <p className="text-sm text-muted-foreground">{scopeLabel && <>{scopeLabel} · </>}{loading ? 'Loading figures…' : kpis ? 'Current pipeline totals' : 'Figures unavailable'}</p>
    </div>
    <div className="grid gap-3 md:grid-cols-3">
      {metrics.map(({ label, amount, note }) => <Card key={label} className="min-w-0 gap-2 shadow-none">
        <CardHeader><CardDescription>{label}</CardDescription><CardTitle className="break-words text-xl font-semibold tracking-tight tabular-nums">
          {amount == null ? '—' : <><span className="text-xs font-medium text-muted-foreground">GH₵</span>{' '}{formatPipelineAmount(amount)}</>}
        </CardTitle></CardHeader>
        <CardContent className="text-xs text-muted-foreground">{note}</CardContent>
      </Card>)}
    </div>
    <Card className="min-w-0 shadow-none">
      <CardContent>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {signals.map(({ label, value }) => <div key={label} className="min-w-0 border-s ps-3">
            <dt className="break-words text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-lg font-semibold tabular-nums">{value == null ? '—' : value.toLocaleString('en-GH')}</dd>
          </div>)}
        </dl>
      </CardContent>
    </Card>
  </section>;
}
