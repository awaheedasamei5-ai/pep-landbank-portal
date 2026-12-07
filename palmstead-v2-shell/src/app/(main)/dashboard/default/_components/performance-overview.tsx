"use client";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { describeHomeCollectionChange } from "./reference-period";
import { useReferenceCollections } from "./use-reference-collections";
import reference from "./reference-home.module.css";
import styles from "./home-collections-chart.module.css";
import { homeCedi } from "./home-currency";

function bucketLabel(key: string, short = false) {
  if (key.length === 4) return key;
  const date = new Date((key.length === 7 ? key + "-01" : key) + "T00:00:00Z");
  return new Intl.DateTimeFormat("en-GH", {
    month: "short", ...(key.length === 7 ? (short ? {} : {year:"numeric"}) : {day:"numeric"}),
    timeZone: "Africa/Accra",
  }).format(date);
}

const trendPercent = new Intl.NumberFormat("en-GH", { style:"percent", maximumFractionDigits:1, signDisplay:"exceptZero" });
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
  const { data, isLoading, isError, isPaused, from, to, comparison, refetch, isFetching } = useReferenceCollections();
  const [expanded,setExpanded]=useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const verified = isError || isPaused ? undefined : data;
  const trend = verified?.trend;
  const current = verified?.total;
  const previous = comparison.isSuccess && !comparison.isPaused ? comparison.data?.total : undefined;
  const change = current === undefined || previous === undefined ? null : describeHomeCollectionChange(current,previous);

  const selectedPoint = trend?.find((point) => point.key === selected) ?? trend?.at(-1);
  const displayPoint = trend?.find((point) => point.key === pointed) ?? selectedPoint;
  const amounts = (trend ?? []).map(({ amount }) => amount);
  const { max, min, marks } = chartBounds(Math.max(0, ...amounts), Math.min(0, ...amounts));
  const span = max - min;
  const level = (amount: number) => span ? (max - amount) / span * 100 : 100;

  return (
    <section className={`${styles.panel} ${reference.chart}`} aria-labelledby="home-collections-title">
      <header className={reference.revenueHead}>
        <h2 id="home-collections-title">Revenue <small>(Collections)</small></h2>
        <button type="button" aria-expanded={expanded} aria-controls="home-collections-details" aria-label={expanded?"Hide collection details":"Show collection details"} className={reference.darkArrow} onClick={()=>setExpanded(v=>!v)}>
          <ArrowUpRight size={17} aria-hidden="true"/>
        </button>
      </header>
      {isLoading ? <p className={styles.status} role="status">Loading collections…</p> : !trend ? (
        <div className={styles.status} role="status">
          <p>Collections could not be verified for these dates.</p>
          <button type="button" className={styles.retry} disabled={isFetching || isPaused} onClick={() => void refetch()}>Retry</button>
        </div>
      ) : (
        <div className={styles.trend}>
          {span > 0 ? (
            <div className={`${styles.plot} ${reference.cleanPlot}`} onPointerLeave={() => setPointed(null)}>
              <div className={styles.axis} aria-hidden="true">{marks.map((value) => <span key={value} data-zero={value === 0} style={{ top: `${level(value)}%` }}>{axisMarks.format(value)}</span>)}</div>
              <div className={styles.guides} aria-hidden="true">
                {marks.map((value) => <span key={value} className={value === 0 ? styles.zero : `${styles.gridline} ${reference.dotGrid}`} style={{ top: `${level(value)}%` }} />)}
                {displayPoint && <span className={styles.guide} style={{ top: `${level(displayPoint.amount)}%` }} />}
              </div>
              <div className={styles.columns} style={{gridTemplateColumns:`repeat(${trend.length}, minmax(1.7rem, 1fr))`}} role="group" aria-label="Select a reporting bucket to inspect approved collections">
                {trend.map(({ key, amount }) => (
                  <button key={key} type="button" className={styles.column}
                    aria-label={`${bucketLabel(key)}: ${homeCedi(amount)}`} aria-pressed={key === selectedPoint?.key}
                    data-highlight={key === displayPoint?.key}
                    onClick={() => {setSelected(key);setPointed(null);}}
                    onPointerEnter={(event) => {if (event.pointerType === "mouse") setPointed(key);}}>
                    <span className={`${styles.track} ${reference.cleanTrack}`} aria-hidden="true">
                      <span className={`${styles.bar} ${reference.chartColumn}`} data-current={key === trend.at(-1)?.key} data-negative={amount < 0}
                        style={{ top: `${level(Math.max(0, amount))}%`, height: `${Math.abs(amount) / span * 100}%` }} />
                      {displayPoint?.key === key && <span className={styles.marker} style={{ top: `${level(amount)}%` }} />}
                    </span>
                    <span className={styles.month} aria-hidden="true">{bucketLabel(key, true)}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : <div className={reference.emptyChart} aria-label="No approved collections in the selected period">
            <div className={reference.emptyChartPlot}><span>{homeCedi(0)}</span></div>
            <div className={reference.emptyChartTicks} aria-hidden="true"><span>{bucketLabel(from,true)}</span>{to!==from&&<span>{bucketLabel(to,true)}</span>}</div>
          </div>}
          <div className={styles.trendHeading}>
            {displayPoint && displayPoint.key !== trend.at(-1)?.key && span > 0 && <p className={styles.readout}>
              <span>{bucketLabel(displayPoint.key)}</span>
              <strong>{homeCedi(displayPoint.amount)}</strong>
            </p>}
          </div>
          <div className={styles.values} id="home-collections-details" hidden={!expanded}>
            <p className={reference.collectionDetail}>Approved collections: <strong>{current===undefined?"Unavailable":homeCedi(current)}</strong>
              {change && <span className={reference.tileDelta} data-trend={change.direction}>
                {change.direction === "unchanged" ? "No change" : change.percent === null
                  ? `${homeCedi(Math.abs(change.amount))} ${change.direction === "up" ? "higher" : "lower"}` : trendPercent.format(change.percent/100)}
              </span>}
            </p>
            <dl>
              {trend.map(({ key, amount }) => <div key={key}>
                <dt>{bucketLabel(key)}</dt>
                <dd>{homeCedi(amount)}</dd>
              </div>)}
            </dl>
          </div>
        </div>
      )}
    </section>
  );
}
