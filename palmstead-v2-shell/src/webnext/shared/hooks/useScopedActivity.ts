"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { requireSupabase } from "@/lib/supabase.client";
import { useSessionStore } from "../../auth/useSessionStore";
import { mapActivityLogRow, mapLeadRow, mapPaymentRow, mapSiteVisitRow } from "../../data/mappers";
import type { Lead } from "../../types/domain";
import { PIPELINE_REGISTER_COLUMNS } from "../lib/pipelineRegisterColumns";
import {
  engagementKey,
  isWorkspaceEnabled,
  matchesApprovedLedger,
  readCompleteRows,
  readForLeadIds,
  sortedIds,
  workspaceMatchesLead,
  type EngagementWorkspace,
} from "../lib/scopedEngagementRead";

type DbRow = Record<string, unknown> & { id: string };

function isDbRow(row: unknown): row is DbRow {
  return !!row && typeof row === "object" && "id" in row && typeof row.id === "string";
}

function verifyRows(data: unknown): DbRow[] {
  if (!Array.isArray(data) || !data.every(isDbRow)) throw new Error("The read returned an unexpected record.");
  return data;
}

export function usePipelineRegister(workspace: Exclude<EngagementWorkspace, "related">, enabled = true) {
  const viewer = useSessionStore((s) => s.profile);
  const key = viewer?.key ?? "";
  const prefix = workspace === "staff" ? "leads" : workspace === "master" ? "leadsAll" : "companyLeads";
  const query = useQuery({
    // Keep existing prefix invalidation for edits, transfer, archive and import.
    queryKey: [prefix, key, viewer?.role, "projected-pipeline-register", workspace],
    enabled: enabled && !!viewer?.active && isWorkspaceEnabled(workspace, viewer),
    queryFn: async ({ signal }) => {
      if (!viewer || !viewer.active || !isWorkspaceEnabled(workspace, viewer)) throw new Error("The workspace is unavailable.");
      const rows = await readCompleteRows<DbRow>(async (offset, limit) => {
        let request = requireSupabase().from("leads").select(PIPELINE_REGISTER_COLUMNS, { count: "exact" }).is("deleted_at", null);
        if (workspace === "staff") request = request.eq("agent_key", viewer.key);
        if (workspace === "company") request = request.eq("agent_key", "company");
        const { data, count, error } = await request.order("id").range(offset, offset + limit - 1).abortSignal(signal);
        if (error || !data) throw new Error("The lead register could not be checked.");
        return { rows: verifyRows(data), total: count };
      }, (row) => row.deleted_at == null && typeof row.agent_key === "string" && workspaceMatchesLead(workspace, viewer, row.agent_key));
      const leads = rows.map(mapLeadRow);
      if (workspace === "company") return leads.sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
      return workspace === "master" ? leads.sort((a, b) => a.name.localeCompare(b.name)) : leads;
    },
  });
  return { ...query, data: query.isSuccess && viewer?.active ? query.data : undefined };
}

const evidence = {
  activity_log: {
    prefix: "scopedActivityAll",
    columns: "id,lead_id,agent_key,agent_name,client,action,detail,created_at,note,method,follow,outcome,call_started_at,call_ended_at",
    map: mapActivityLogRow,
  },
  site_visits: {
    prefix: "siteVisitsAll",
    columns: "id,lead_id,agent_key,agent_name,client_pool,name,site,visit_date,visit_time,status,attended,deleted_at,created_at",
    map: mapSiteVisitRow,
  },
  payments: {
    prefix: "payments",
    columns: "id,lead_id,agent_key,client_name,amount,payment_date,payment_method,status,created_at",
    map: mapPaymentRow,
  },
} as const;

function useLeadEvidence<T>(
  leads: Lead[] | undefined,
  workspace: EngagementWorkspace,
  table: keyof typeof evidence,
  mapRow: (row: DbRow) => T,
) {
  const viewer = useSessionStore((s) => s.profile);
  const leadIds = useMemo(() => leads && viewer
    ? sortedIds(leads.filter((lead) => workspaceMatchesLead(workspace, viewer, lead.agent)).map((lead) => lead.id))
    : undefined, [leads, viewer, workspace]);
  const config = evidence[table];
  const query = useQuery({
    queryKey: engagementKey(config.prefix, workspace, viewer, leadIds),
    enabled: !!viewer?.active && isWorkspaceEnabled(workspace, viewer) && leadIds !== undefined,
    queryFn: ({ signal }) => {
      if (!viewer || !viewer.active || !leadIds || !isWorkspaceEnabled(workspace, viewer)) throw new Error("The workspace is unavailable.");
      return readForLeadIds(leadIds, async (ids) => {
        const allowed = new Set(ids);
        const rows = await readCompleteRows<DbRow>(async (offset, limit) => {
          let request = requireSupabase().from(table).select(config.columns, { count: "exact" }).in("lead_id", ids);
          if (table === "site_visits") {
            request = request.is("deleted_at", null);
            if (workspace === "staff") request = request.eq("client_pool", "personal");
            if (workspace === "company") request = request.eq("client_pool", "company");
          }
          if (table === "payments") request = request.eq("status", "approved");
          const { data, count, error } = await request.order("id").range(offset, offset + limit - 1).abortSignal(signal);
          if (error || !data) throw new Error("Pipeline activity could not be checked.");
          return { rows: verifyRows(data), total: count };
        }, (row) => typeof row.lead_id === "string" && allowed.has(row.lead_id)
          && (table !== "site_visits" || (row.deleted_at == null
            && (workspace !== "staff" || row.client_pool === "personal")
            && (workspace !== "company" || row.client_pool === "company")))
          && (table !== "payments" || (row.status === "approved" && row.amount != null && typeof row.payment_date === "string" && Number.isFinite(Number(row.amount)))));
        return rows.map(mapRow);
      });
    },
  });
  return { ...query, data: query.isSuccess && viewer?.active ? query.data : undefined };
}

function mapActivity(r: DbRow) {
  return mapActivityLogRow({ ...r, created_at: r.created_at ?? "" });
}

export function useScopedActivity(leads: Lead[] | undefined, workspace: EngagementWorkspace = "related") {
  const result = useLeadEvidence(leads, workspace, "activity_log", mapActivity);
  const data = useMemo(() => (result.data ?? []).slice().sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)), [result.data]);
  return { ...result, data };
}

export function useScopedPayments(leads: Lead[] | undefined, workspace: EngagementWorkspace) {
  const query = useLeadEvidence(leads, workspace, "payments", mapPaymentRow);
  const cashVerified = useMemo(() => !!leads && !!query.data && matchesApprovedLedger(leads, query.data), [leads, query.data]);
  return { ...query, data: cashVerified ? query.data : undefined, cashVerified };
}

export function useScopedVisits(leads: Lead[] | undefined, workspace: EngagementWorkspace) {
  return useLeadEvidence(leads, workspace, "site_visits", mapSiteVisitRow);
}
