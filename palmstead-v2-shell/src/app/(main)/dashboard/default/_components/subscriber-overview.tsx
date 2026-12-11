"use client";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { pipelineGroupHref } from "@/lib/palmstead/home-drilldown";
import { useOverviewPipeline } from "@/lib/palmstead/use-manager-overview";
import { useAuthStore } from "@/stores/auth/auth-store";
import reference from "./reference-home.module.css";
import styles from "./home-workspace.module.css";
import { homeCedi } from "./home-currency";

const stageNames: Record<string,string> = { "1":"New", "2A":"Site visit", "2B":"Reserved", "3":"Documents", "4":"Closed", Lost:"Lost" };
const colors = ["#6489f4", "#f3a078", "#f5cc50", "#ef7e83", "#46d69b", "#9784ef", "#3bbacf", "#939bb8"];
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
    <section className={`${styles.pipelinePanel} ${reference.pipeline}`} aria-label="Pipeline at a glance">
      <header className={reference.revenueHead}>
        <h2>Pipeline at a glance</h2>
        <Link href="/dashboard/pipeline" className={reference.darkArrow} aria-label="Open pipeline"><ArrowUpRight size={17} aria-hidden="true" /></Link>
      </header>
      {!ready ? <p className={styles.pipelineStatus} role="status">{isLoading ? "Loading pipeline…" : "Pipeline could not load."}</p> : (
        <div className={styles.pipelineBody}>
          <div className={reference.compactPipelineBody}>
              <div className={reference.ring}>
                <Link href="/dashboard/pipeline" className={reference.ringCenter} aria-label={`Open pipeline: ${mode === "team" && data ? homeCedi(data.pipelineValue) : `${data?.totalLeads ?? 0} leads`}`}>
                  <strong>{mode === "team" && data ? homeCedi(data.pipelineValue) : data?.totalLeads.toLocaleString("en-GH") ?? "—"}</strong>
                </Link>
                <svg aria-hidden="true" viewBox="0 0 128 128" xmlns="http://www.w3.org/2000/svg">
                  <circle cx="64" cy="64" r="42" fill="none" stroke="var(--ref-canvas)" strokeWidth="19" />
                  {plotted.map(({key,color,amount},index) => {
                    const share = amount / total * 100;
                    const offset = plotted.slice(0,index).reduce((value,segment) => value + segment.amount / total * 100, 0);
                    return <circle key={key} cx="64" cy="64" r="42" fill="none" stroke={color} strokeWidth="19" pathLength="100" className={reference.ringArc} data-active={selected===key || undefined}
                      strokeDasharray={`${share} ${100-share}`} strokeDashoffset={-offset} transform="rotate(-90 64 64)" />;
                  })}
                </svg>
              </div>
            {segments.length > 0 ? <div className={reference.breakdown}>
              <details open className={reference.accordion}>
                <summary>{mode === "team" ? "By staff" : "By stage"}</summary>
                {manager && <button type="button" className={reference.switchBreakdown} onClick={()=>{setView(mode === "team"?"stages":"team");setSelected(null);}}>{mode === "team"?"View by stage":"View by staff"}</button>}
                <ul className={styles.pipelineChoices} aria-label={mode === "team" ? "Pipeline value by person" : "Leads by stage"}>{segments.slice(0,4).map(renderChoice)}</ul>
              </details>
              {segments.length > 4 && <details className={reference.accordion}><summary>More {mode === "team" ? "people" : "stages"} ({segments.length - 4})</summary><ul className={styles.pipelineChoices}>{segments.slice(4).map(renderChoice)}</ul></details>}
            </div> : <p className={styles.pipelineStatus}>No pipeline data yet.</p>}
          </div>
        </div>
      )}
    </section>
  );
}
