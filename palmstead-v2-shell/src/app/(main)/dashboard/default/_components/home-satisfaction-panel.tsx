"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, MessageSquareHeart } from "lucide-react";

import Link from "@/app/(main)/dashboard/_components/portal-route-link";
import { parseHomeSatisfaction } from "@/lib/palmstead/home-satisfaction";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";
import { useSessionStore } from "@/webnext/auth/useSessionStore";

import styles from "./home-satisfaction-panel.module.css";

const enabled = process.env.NEXT_PUBLIC_HOME_SATISFACTION === "true";
const formatter = new Intl.DateTimeFormat("en-GH", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function HomeSatisfactionPanel() {
  const profile = useAuthStore((state) => state.profile);
  const demo = useSessionStore((state) => state.demoMode);
  const active = enabled && profile?.active === true && Boolean(profile.key) && !demo
    && (profile.role === "manager" || profile.role === "agent");
  const score = useQuery({
    queryKey: ["homeSatisfaction", profile?.key, profile?.role],
    enabled: active,
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await requireSupabase().rpc("home_satisfaction_v1").abortSignal(signal);
      if (error) throw error;
      return parseHomeSatisfaction(data, profile?.role === "manager");
    },
  });
  if (!active) return null;

  const data = score.isError || score.isPaused ? undefined : score.data;
  const dateRange = data ? formatter.formatRange(new Date(data.from), new Date(data.through)) : null;
  return (
    <section aria-labelledby="home-satisfaction-title" className={styles.panel}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}><MessageSquareHeart size={15} aria-hidden="true" /> Client experience</p>
          <h2 id="home-satisfaction-title">Site visit satisfaction</h2>
        </div>
        <span className={styles.scope}>{data?.scope === "company" ? "Company visits" : data?.scope === "mine" ? "Visits I logged" : "Scope not verified"}</span>
      </header>
      {score.isPending && !score.isPaused ? <p role="status">Loading feedback…</p> : !data ? (
        <div role="status" className={styles.info}>
          Feedback could not be verified.
          <button type="button" disabled={score.isFetching || score.isPaused} onClick={() => void score.refetch()}>Retry</button>
        </div>
      ) : data.state === "empty" ? <p className={styles.info}>No eligible feedback in this period.</p>
        : data.state === "insufficient" ? <p className={styles.info}>Fewer than 5 ratings. The score will appear once there are enough responses.</p>
        : (
          <div className={styles.score}>
            <strong className={styles.rate}>{data.positivePercent}%</strong>
            <span>rated the visit 4 or 5 out of 5</span>
            <meter aria-label="Percentage rating the visit 4 or 5 out of 5" min={0} max={100} value={data.positivePercent} />
            <p>{data.average.toFixed(1)}/5 average from {data.responses} ratings</p>
          </div>
        )}
      <footer className={styles.footer}>
        {dateRange && <small>{dateRange} · Ghana time</small>}
        {data?.scope === "company" && <Link href="/dashboard/site-visits/experience">Open Site Visit Experience <ArrowUpRight size={14} aria-hidden="true" /></Link>}
      </footer>
    </section>
  );
}
