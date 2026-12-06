"use client";

import { matchesPipelineBalance } from "@/lib/palmstead/home-drilldown";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { completeHomeRows, homeAccraMonth, homeCollectionTrend, homeCollectionsPeriod } from "./home-reporting-period";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

const STAGES = ["1", "2A", "2B", "3", "4", "Lost"] as const;

export interface ManagerOverview {
  totalLeads: number;
  pipelineValue: number;
  collected: number;
  outstanding: number;
  fullyPaidCount: number;
  openComplaints: number;
  siteVisitsCount: number;
  stageFunnel: { stage: string; count: number }[];
  byAgent: { key: string; name: string; leadCount: number; value: number }[];
  collectedTrend: number[];
}

type LeadRow = { agent_key: string; grand_total: number | null; amt_paid: number | null; stage: string };
type StaffRow = { agent_key: string; name: string };

function useOverviewScope() {
  const profile = useAuthStore((state) => state.profile);
  return { staffKey: profile?.key, isManager: profile?.role === "manager" };
}

function collectLeads(leads: LeadRow[]) {
  let pipelineValue = 0, collected = 0, outstanding = 0, fullyPaidCount = 0;
  const stages = new Map<string, number>();
  const byAgent = new Map<string, { key: string; leadCount: number; value: number }>();
  for (const lead of leads) {
    const value = Number(lead.grand_total ?? 0);
    const paid = Number(lead.amt_paid ?? 0);
    pipelineValue += value;
    collected += paid;
    outstanding += Math.max(value - paid, 0);
    if (matchesPipelineBalance("fully-paid", value, paid)) fullyPaidCount += 1;
    stages.set(lead.stage, (stages.get(lead.stage) ?? 0) + 1);
    const current = byAgent.get(lead.agent_key);
    if (current) {
      current.leadCount += 1;
      current.value += value;
    } else {
      byAgent.set(lead.agent_key, { key: lead.agent_key, leadCount: 1, value });
    }
  }
  return {
    totalLeads: leads.length,
    pipelineValue,
    collected,
    outstanding,
    fullyPaidCount,
    stageFunnel: STAGES.map((stage) => ({ stage, count: stages.get(stage) ?? 0 })),
    byAgent: [...byAgent.values()].sort((a, b) => b.value - a.value),
  };
}

function labelAgentTotals(totals: ReturnType<typeof collectLeads>["byAgent"], staff: StaffRow[]) {
  const names = new Map<string, string>();
  for (const row of staff) {
    if (!names.has(row.agent_key)) names.set(row.agent_key, row.name);
  }
  return totals.map((agent) => ({
    ...agent,
    name: agent.key === "company" ? "Company Leads" : names.get(agent.key) ?? agent.key,
  }));
}

export function useOverviewLeads() {
  const { staffKey, isManager } = useOverviewScope();
  return useQuery({
    queryKey: ["homeOverview", staffKey, isManager, "leads"],
    enabled: Boolean(staffKey),
    queryFn: async () => {
      const query = requireSupabase().from("leads").select("agent_key,grand_total,amt_paid,stage", { count: "exact" }).is("deleted_at", null);
      return collectLeads(completeHomeRows<LeadRow>(await (isManager ? query : query.eq("agent_key", staffKey!))));
    },
  });
}

function useOverviewStaff(enabled = true) {
  const { staffKey, isManager } = useOverviewScope();
  return useQuery({
    queryKey: ["homeOverview", staffKey, isManager, "staff"],
    enabled: Boolean(staffKey && enabled),
    queryFn: async () => {
      const query = requireSupabase().from("profiles").select("agent_key,name").eq("active", true);
      const { data, error } = await (isManager ? query : query.eq("agent_key", staffKey!));
      if (error) throw error;
      return (data ?? []) as StaffRow[];
    },
  });
}

export function useOverviewPipeline(showTeam: boolean) {
  const leads = useOverviewLeads();
  const staff = useOverviewStaff(showTeam);
  return {
    data: leads.data,
    byAgent: leads.data && (!showTeam || staff.data)
      ? labelAgentTotals(leads.data.byAgent, staff.data ?? [])
      : [],
    isReady: Boolean(leads.data && (!showTeam || staff.data)),
    isLoading: leads.isLoading || (showTeam && staff.isLoading),
    isError: leads.isError || (showTeam && staff.isError),
  };
}

export function useOverviewComplaints() {
  const { staffKey, isManager } = useOverviewScope();
  return useQuery({
    queryKey: ["homeOverview", staffKey, isManager, "complaints"],
    enabled: Boolean(staffKey),
    queryFn: async () => {
      const query = requireSupabase().from("complaints").select("status", { count: "exact" });
      return completeHomeRows<{ status: string }>(await (isManager ? query : query.eq("agent_key", staffKey!)))
        .filter((row) => row.status !== "Resolved").length;
    },
  });
}

export function useOverviewCollections() {
  const { staffKey, isManager } = useOverviewScope();
  const [period, setPeriod] = useState(homeAccraMonth);

  useEffect(() => {
    const sync = () => setPeriod(homeAccraMonth());
    sync();
    const tick = window.setInterval(sync, 30_000);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  const query = useQuery({
    queryKey: ["homeOverview", staffKey, isManager, "collections", period],
    enabled: Boolean(staffKey),
    queryFn: async ({ signal }) => {
      const { from, through } = homeCollectionsPeriod(period);
      const read = requireSupabase().from("payments").select("amount,payment_date", { count: "exact" })
        .eq("status", "approved").gte("payment_date", from).lte("payment_date", through);
      const result = await (isManager ? read : read.eq("agent_key", staffKey!)).abortSignal(signal);
      return homeCollectionTrend(period, completeHomeRows<{ amount: number; payment_date: string }>(result));
    },
  });
  return { ...query, period };
}

/** Analytics still needs the full overview; Home's widgets subscribe independently. */
export function useManagerOverview() {
  const { staffKey, isManager } = useOverviewScope();
  const pipeline = useOverviewPipeline(true);
  const complaints = useOverviewComplaints();
  const collections = useOverviewCollections();
  const visits = useQuery({
    queryKey: ["homeOverview", staffKey, isManager, "visits"],
    enabled: Boolean(staffKey),
    queryFn: async () => {
      const query = requireSupabase().from("site_visits").select("id").is("deleted_at", null);
      const { data, error } = await (isManager ? query : query.eq("agent_key", staffKey!));
      if (error) throw error;
      return (data ?? []).length;
    },
  });

  const data: ManagerOverview | undefined =
    pipeline.data && pipeline.isReady && complaints.data !== undefined &&
    collections.data !== undefined && visits.data !== undefined
      ? {
          ...pipeline.data,
          byAgent: pipeline.byAgent,
          openComplaints: complaints.data,
          collectedTrend: collections.data.map((point) => point.collected),
          siteVisitsCount: visits.data,
        }
      : undefined;
  return {
    data,
    isLoading: pipeline.isLoading || complaints.isLoading || collections.isLoading || visits.isLoading,
    isError: pipeline.isError || complaints.isError || collections.isError || visits.isError,
  };
}
