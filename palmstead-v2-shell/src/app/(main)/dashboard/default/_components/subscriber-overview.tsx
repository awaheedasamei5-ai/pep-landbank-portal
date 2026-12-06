"use client";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { useState } from "react";
import { pipelineGroupHref } from "@/lib/palmstead/home-drilldown";
import { useOverviewPipeline } from "@/lib/palmstead/use-manager-overview";
import { useAuthStore } from "@/stores/auth/auth-store";
import styles from "./home-workspace.module.css";
import { homeCedi } from "./home-currency";

const stageNames: Record<string,string> = { "1":"New", "2A":"Site visit", "2B":"Reserved", "3":"Documents", "4":"Closed", Lost:"Lost" };
const colors = ["#2868e9", "#0d9488", "#7c52d7", "#d18424", "#5588c5", "#ba617d", "#0891b2", "#65a30d"];
function percentage(value: number, total: number) {
  if (total <= 0 || value <= 0) return "0%";
  const share = value / total * 100;
  return share < .5 ? "<1%" : `${Math.round(share)}%`;
}

export function SubscriberOverview() {
  const manager = useAuthStore((s) => s.profile?.role === "manager");
  const [view, setView] = useState<"team" | "stages">("team");
  const [selected, setSelected] = useState<string | null>(null);
  const mode = manager ? view : "stages";
  const { data, byAgent, isLoading, isError, isReady } = useOverviewPipeline(mode === "team");
  const source = mode === "team"
    ? byAgent.map(({key,name,value}) => ({ key, name:key === "company" ? "Company leads" : name, amount:value }))
    : (data?.stageFunnel ?? []).map(({stage,count}) => ({ key:stage, name:stageNames[stage] ?? stage, amount:count }));
  const segments = source.map((item,index) => {
    const first = item.name.trim().split(/\s+/)[0];
    const duplicate = source.some((other) => other.key !== item.key && other.name.trim().split(/\s+/)[0].toLowerCase() === first.toLowerCase());
    return {
      ...item, color:colors[index % colors.length],
      label:mode !== "team" || item.key === "company" || duplicate ? item.name : first || "Unnamed",
      value:mode === "team" ? homeCedi(item.amount) : `${item.amount} leads`,
    };
  });
  const plotted = segments.filter(({amount}) => amount > 0);
  const total = plotted.reduce((sum,{amount}) => sum + amount,0);
  const active = segments.find(({ key }) => key === selected) ?? plotted[0] ?? segments[0];
  const shownRings = plotted.slice(0,4);
  const rings = active && active.amount > 0 && !shownRings.some(({key}) => key === active.key) ? [...shownRings.slice(0,3),active] : shownRings;
  const ready = isReady && !isLoading && !isError;
  const renderChoice = (segment: (typeof segments)[number]) => (
    <li key={segment.key}>
      <Link prefetch={false} href={pipelineGroupHref(mode,segment.key)} aria-label={`Open ${segment.name}: ${segment.value}`} data-highlight={active?.key === segment.key}
        onFocus={() => setSelected(segment.key)} onPointerEnter={(event) => { if (event.pointerType === "mouse") setSelected(segment.key); }}>
        <span className={styles.pipelineSwatch} aria-hidden="true" style={{ backgroundColor:segment.color }} /><span className={styles.pipelineName}>{segment.label}</span>
        <span className={styles.pipelineShare}>{percentage(segment.amount,total)}</span>
      </Link>
    </li>
  );

  return (
    <section className={styles.pipelinePanel} aria-label="Pipeline at a glance">
      <header className={styles.pipelineHead}>
        <h2>Pipeline at a glance</h2>
        {manager && <fieldset aria-label="Pipeline view">
          <button type="button" onClick={() => {setView("team");setSelected(null);}} aria-pressed={mode === "team"}>By person</button>
          <button type="button" onClick={() => {setView("stages");setSelected(null);}} aria-pressed={mode === "stages"}>By stage</button>
        </fieldset>}
      </header>
      {!ready ? <p className={styles.pipelineStatus} role="status">{isLoading ? "Loading pipeline…" : "Pipeline could not load."}</p> : (
        <div className={styles.pipelineBody}>
          <div className={styles.pipelineValue}>
            <span>{mode === "team" ? "Pipeline value" : "Total leads"}</span>
            {data ? <Link href="/dashboard/pipeline" className={styles.pipelineValueLink} aria-label={mode === "team" ? "Open Master Pipeline" : "Open pipeline leads"}><strong>{mode === "team" ? homeCedi(data.pipelineValue) : data.totalLeads.toLocaleString("en-GH")}</strong></Link> : <strong>Unavailable</strong>}
          </div>
          <div className={styles.pipelineBalance}>
            {total > 0 && (
              <div className={styles.pipelineChart} aria-hidden="true">
                <svg viewBox="0 0 160 160" xmlns="http://www.w3.org/2000/svg">
                  {rings.map(({key,color,amount},index) => {
                    const radius = 68 - index * 10;
                    const share = amount / total * 100;
                    return <g key={key}>
                      <circle cx="80" cy="80" r={radius} fill="none" stroke="currentColor" strokeWidth="6" className={styles.pipelineTrack} />
                      <circle cx="80" cy="80" r={radius} fill="none" stroke={color} strokeWidth="6" pathLength="100"
                        strokeDasharray={`${share} 100`} strokeLinecap="round" transform="rotate(-90 80 80)" opacity={active?.key === key ? 1 : .67} />
                    </g>;
                  })}
                </svg>
                <div className={styles.pipelineChartCenter}>
                  <strong>{active ? percentage(active.amount,total) : "—"}</strong>
                  <span>of total</span>
                </div>
              </div>
            )}
            {segments.length > 0 ? <>
              <ul className={styles.pipelineChoices} aria-label={mode === "team" ? "Pipeline value by person" : "Leads by stage"}>{segments.slice(0,4).map(renderChoice)}</ul>
              {active && <p className={styles.pipelineRead}><span>{active.name}</span><strong>{active.value}{total > 0 && ` · ${percentage(active.amount,total)}`}</strong></p>}
              {segments.length > 4 && <details className={styles.pipelineMore}><summary>More {mode === "team" ? "people" : "stages"} ({segments.length - 4})</summary><ul>{segments.slice(4).map(renderChoice)}</ul></details>}
            </> : <p className={styles.pipelineStatus}>No pipeline data yet.</p>}
          </div>
        </div>
      )}
      <Link href="/dashboard/pipeline" className={styles.pipelineLink}>Explore pipeline</Link>
    </section>
  );
}
