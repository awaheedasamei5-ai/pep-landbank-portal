"use client";

import { useState } from "react";
import { homeMonthLabel } from "@/lib/palmstead/home-reporting-period";
import { useOverviewCollections } from "@/lib/palmstead/use-manager-overview";
import reference from "./reference-home.module.css";
import styles from "./home-collections-chart.module.css";
import { homeCedi } from "./home-currency";

const axisMarks = new Intl.NumberFormat("en-GH", { notation: "compact", maximumFractionDigits: 1 });

function chartBounds(high: number, low: number) {
  const span = high - low;
  if (!span) return { min: 0, max: 0, marks: [] };
  const power = 10 ** Math.floor(Math.log10(span / 4));
  const step = ([1, 2, 2.5, 5, 10].find((factor) => factor * power >= span / 4) ?? 10) * power;
  const first = Math.floor(low / step);
  const last = Math.ceil(high / step);
  return { min: first * step, max: last * step, marks: Array.from({ length: last - first + 1 }, (_, i) => (last - i) * step) };
}

export function PerformanceOverview() {
  const { data, isLoading, isError, isPaused, period, isManager, refetch, isFetching } = useOverviewCollections();
  const [selected, setSelected] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const verified = isError || isPaused ? undefined : data;
  const trend = verified?.trend;
  const current = verified?.current;
  const selectedPoint = trend?.find((point) => point.month === selected) ?? trend?.at(-1);
  const displayPoint = trend?.find((point) => point.month === pointed) ?? selectedPoint;
  const amounts = (trend ?? []).map(({ collected }) => collected);
  const { max, min, marks } = chartBounds(Math.max(0, ...amounts), Math.min(0, ...amounts));
  const span = max - min;
  const level = (amount: number) => span ? (max - amount) / span * 100 : 100;

  return (
    <section className={`${styles.panel} ${reference.chart}`} aria-labelledby="home-collections-title">
      <header className={styles.heading}>
        <div>
          <h2 id="home-collections-title">Collected this month</h2>
          <p className={`${styles.amount} ${reference.chartAmount}`}>{isLoading ? "Loading…" : current === undefined ? "Unavailable" : homeCedi(current)}</p>
        </div>
        <p className={styles.period}>{homeMonthLabel(period)} · {isManager ? "Company-wide" : "Credited to you"}</p>
      </header>
      {isLoading ? <p className={styles.status} role="status">Loading collections…</p> : !trend ? (
        <div className={styles.status} role="status">
          <p>{verified?.trend === null ? "This month is verified. The six-month history could not be loaded in full." : "Collections could not be verified."}</p>
          <button type="button" className={styles.retry} disabled={isFetching || isPaused} onClick={() => void refetch()}>Retry</button>
        </div>
      ) : (
        <div className={styles.trend}>
          {span > 0 ? (
            <div className={styles.plot} onPointerLeave={() => setPointed(null)}>
              <div className={styles.axis} aria-hidden="true">{marks.map((value) => <span key={value} data-zero={value === 0} style={{ top: `${level(value)}%` }}>{axisMarks.format(value)}</span>)}</div>
              <div className={styles.guides} aria-hidden="true">
                {marks.map((value) => <span key={value} className={value === 0 ? styles.zero : styles.gridline} style={{ top: `${level(value)}%` }} />)}
                {displayPoint && <span className={styles.guide} style={{ top: `${level(displayPoint.collected)}%` }} />}
              </div>
              <div className={styles.columns} role="group" aria-label="Select a month to inspect approved collections">
                {trend.map(({ month, collected }) => (
                  <button key={month} type="button" className={styles.column}
                    aria-label={`${homeMonthLabel(month)}: ${homeCedi(collected)}`} aria-pressed={month === selectedPoint?.month}
                    data-highlight={month === displayPoint?.month}
                    onClick={() => {setSelected(month);setPointed(null);}}
                    onPointerEnter={(event) => {if (event.pointerType === "mouse") setPointed(month);}}>
                    <span className={styles.track} aria-hidden="true">
                      <span className={`${styles.bar} ${reference.chartColumn}`} data-current={month === period} data-negative={collected < 0}
                        style={{ top: `${level(Math.max(0, collected))}%`, height: `${Math.abs(collected) / span * 100}%` }} />
                      {displayPoint?.month === month && <span className={styles.marker} style={{ top: `${level(collected)}%` }} />}
                    </span>
                    <span className={styles.month}>{homeMonthLabel(month, true)}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : <p className={styles.status}>Approved collections totalled zero in each of these months.</p>}
          <div className={styles.trendHeading}>
            {displayPoint && displayPoint.month !== period && span > 0 && <p className={styles.readout}>
              <span>{homeMonthLabel(displayPoint.month)}</span>
              <strong>{homeCedi(displayPoint.collected)}</strong>
            </p>}
          </div>
          <details className={styles.values}>
            <summary>View monthly amounts</summary>
            <dl>
              {trend.map(({ month, collected }) => <div key={month}>
                <dt>{homeMonthLabel(month)}{month === period && <small>So far</small>}</dt>
                <dd>{homeCedi(collected)}</dd>
              </div>)}
            </dl>
          </details>
        </div>
      )}
    </section>
  );
}
