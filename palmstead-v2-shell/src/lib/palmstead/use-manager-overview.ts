"use client";

import { useQuery } from "@tanstack/react-query";

import { monthKey, shiftMonth, today } from "@/lib/palmstead/format";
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
    if (value > 0 && paid >= value) fullyPaidCount += 1;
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
      const query = requireSupabase().from("leads").select("agent_key,grand_total,amt_paid,stage").is("deleted_at", null);
      const { data, error } = await (isManager ? query : query.eq("agent_key", staffKey!));
      if (error) throw error;
      return collectLeads((data ?? []) as LeadRow[]);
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
      const query = requireSupabase().from("complaints").select("status");
      const { data, error } = await (isManager ? query : query.eq("agent_key", staffKey!));
      if (error) throw error;
      return (data ?? []).filter((row) => row.status !== "Resolved").length;
    },
  });
}

export function useOverviewCollections() {
  const { staffKey, isManager } = useOverviewScope();
  return useQuery({
    queryKey: ["homeOverview", staffKey, isManager, "collections"],
    enabled: Boolean(staffKey),
    queryFn: async () => {
      const months = Array.from({ length: 6 }, (_, i) => shiftMonth(today().slice(0, 7), i - 5));
      const query = requireSupabase().from("payments").select("amount,payment_date").eq("status", "approved").gte("payment_date", `${months[0]}-01`);
      const { data, error } = await (isManager ? query : query.eq("agent_key", staffKey!));
      if (error) throw error;
      const sums = new Map(months.map((month) => [month, 0]));
      for (const row of data ?? []) {
        const month = monthKey(row.payment_date);
        if (sums.has(month)) sums.set(month, (sums.get(month) ?? 0) + Number(row.amount ?? 0));
      }
      return months.map((month) => sums.get(month) ?? 0);
    },
  });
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
          collectedTrend: collections.data,
          siteVisitsCount: visits.data,
        }
      : undefined;
  return {
    data,
    isLoading: pipeline.isLoading || complaints.isLoading || collections.isLoading || visits.isLoading,
    isError: pipeline.isError || complaints.isError || collections.isError || visits.isError,
  };
}
