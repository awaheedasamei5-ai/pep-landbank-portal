"use client";

import { ghs } from "@/lib/palmstead/format";
import { homeMonthLabel } from "@/lib/palmstead/home-reporting-period";
import { useOverviewCollections } from "@/lib/palmstead/use-manager-overview";

import styles from "./home-collections-chart.module.css";

export function PerformanceOverview() {
  const { data, isLoading, isError, isPaused, period, refetch, isFetching } = useOverviewCollections();
  const trend = isError || isPaused ? undefined : data;
  const currentMonth = trend?.find((point) => point.month === period)?.collected;
  const amounts = (trend ?? []).map(({ collected }) => collected);
  const high = Math.max(0, ...amounts);
  const low = Math.min(0, ...amounts);
  const span = high - low;
  const baseline = span ? high / span * 100 : 100;

  return (
    <section className={styles.panel} aria-labelledby="home-collections-title">
      <header className={styles.heading}>
        <div>
          <h2 id="home-collections-title">Collected this month</h2>
          <p className={styles.amount}>{isLoading ? "Loading…" : currentMonth === undefined ? "Unavailable" : ghs(currentMonth)}</p>
        </div>
        <p className={styles.period}>{homeMonthLabel(period)} · Ghana time</p>
      </header>
      {isLoading ? <p className={styles.status} role="status">Loading collections…</p> : !trend ? (
        <div className={styles.status} role="status">
          <p>Collections could not be verified.</p>
          <button type="button" className={styles.retry} disabled={isFetching || isPaused} onClick={() => void refetch()}>Retry</button>
        </div>
      ) : (
        <div className={styles.trend}>
          <h3>Approved payments · last six months</h3>
          {span > 0 ? (
            <div className={styles.plot} aria-hidden="true">
              {trend.map(({ month, collected }) => (
                <div className={styles.column} key={month}>
                  <div className={styles.track}>
                    <span className={styles.zero} style={{ top: `${baseline}%` }} />
                    {collected !== 0 && <span
                      className={styles.bar}
                      data-current={month === period}
                      data-negative={collected < 0}
                      style={{ top: `${(high - Math.max(0, collected)) / span * 100}%`, height: `${Math.abs(collected) / span * 100}%` }}
                      title={`${homeMonthLabel(month)}: ${ghs(collected)}`}
                    />}
                  </div>
                  <span>{homeMonthLabel(month, true)}</span>
                </div>
              ))}
            </div>
          ) : <p className={styles.status}>Approved collections totalled zero in each of these months.</p>}
          <details className={styles.values}>
            <summary>View monthly amounts</summary>
            <dl>
              {trend.map(({ month, collected }) => <div key={month}>
                <dt>{homeMonthLabel(month)}{month === period && <small>So far</small>}</dt>
                <dd>{ghs(collected)}</dd>
              </div>)}
            </dl>
          </details>
        </div>
      )}
    </section>
  );
}
