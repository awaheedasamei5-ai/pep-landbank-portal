import { useId, type CSSProperties } from 'react';
import { CircleCheck, Clock3, Flag, Layers3, MapPin, ScanLine, Wallet } from 'lucide-react';
import type { PipelineKpis } from '../lib/pipelineListLogic';
import { collectionCoverage, formatPipelineAmount } from '../lib/pipelineOverviewPresentation';
import styles from './PipelineRegister.module.css';

interface PipelineOverviewProps {
  kpis: PipelineKpis | null;
  siteVisits: number | null;
  loading: boolean;
}

function Amount({ amount }: { amount: number | null }) {
  return (
    <dd className={styles.amount}>
      {amount === null ? '—' : <><span className={styles.currency}>GHS</span>{' '}{formatPipelineAmount(amount)}</>}
    </dd>
  );
}

export function PipelineOverview({ kpis, siteVisits, loading }: PipelineOverviewProps) {
  const headingId = useId();
  const coverage = kpis ? collectionCoverage(kpis.collected, kpis.pipelineValue) : null;
  const signals = [
    { label: 'Fully paid', value: kpis?.fullyPaid, Icon: CircleCheck, tone: 'ok' },
    { label: 'Site visits', value: siteVisits, Icon: MapPin, tone: 'visit' },
    { label: 'High priority', value: kpis?.highPriority, Icon: Flag, tone: 'due' },
    { label: 'Allocation ready', value: kpis?.allocationReady, Icon: ScanLine, tone: 'ok' },
  ] as const;

  return (
    <section className={styles.overview} aria-labelledby={headingId} aria-busy={loading}>
      <div className={styles.overviewHeading}>
        <h2 id={headingId}>Pipeline snapshot</h2>
        <p>{kpis ? 'Register totals' : loading ? 'Loading figures…' : 'Figures unavailable'}</p>
      </div>
      <dl className={styles.ledger}>
        <div className={`${styles.metric} ${styles.total}`}>
          <dt><Layers3 className={styles.metricIcon} aria-hidden="true" /> Pipeline value</dt>
          <Amount amount={kpis?.pipelineValue ?? null} />
          <dd className={styles.note}>Total value of included leads</dd>
        </div>
        <div className={`${styles.metric} ${styles.collected}`}>
          <dt><Wallet className={styles.metricIcon} aria-hidden="true" /> Collected</dt>
          <Amount amount={kpis?.collected ?? null} />
          <dd className={styles.note}>
            {coverage ? `${coverage.label} of pipeline value` : 'Payments recorded against leads'}
            {coverage && (
              <span aria-hidden="true" className={styles.track}>
                <span className={styles.fill} style={{ '--fill': coverage.fraction } as CSSProperties} />
              </span>
            )}
          </dd>
        </div>
        <div className={`${styles.metric} ${styles.outstanding}`}>
          <dt><Clock3 className={styles.metricIcon} aria-hidden="true" /> Outstanding</dt>
          <Amount amount={kpis?.outstanding ?? null} />
          <dd className={styles.note}>Remaining balance</dd>
        </div>
      </dl>
      <dl className={styles.signals}>
        {signals.map(({ label, value, Icon, tone }) => (
          <div className={styles.signal} data-tone={tone} key={label}>
            <Icon className={styles.signalIcon} aria-hidden="true" />
            <dt>{label}</dt>
            <dd>{value === undefined || value === null ? '—' : value.toLocaleString('en-GH')}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
