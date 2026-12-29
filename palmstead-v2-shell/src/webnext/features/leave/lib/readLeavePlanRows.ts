import type { SupabaseClient } from "@supabase/supabase-js";
import { readCompleteRows } from "../../../shared/lib/scopedEngagementRead";
import type { LeaveRequest } from "../../../types/domain";

export type LeavePlanRow = Pick<LeaveRequest, "id" | "agentKey" | "agentName" | "dates" | "status" | "isEmergency">;
export type LeavePlanReadScope = { kind: "team" } | { kind: "personal"; key: string };

export async function readLeavePlanRows(client: SupabaseClient, scope: LeavePlanReadScope, signal?: AbortSignal): Promise<LeavePlanRow[]> {
  if (scope.kind === "personal" && !scope.key) throw new Error("Sign-in could not be verified");
  const statuses = scope.kind === "team" ? ["pending", "approved"] : ["planned", "pending", "approved"];
  // Keep complete date arrays (including dates in adjacent years). The PDF
  // selects exact calendar dates, not the stored request year; older records
  // may span years, and a closure or expired start can affect a whole request.
  const rows = await readCompleteRows(async (offset, limit) => {
    let query = client.from("leave_requests")
      .select("id,agent_key,agent_name,dates,status,is_emergency", { count: "exact" })
      .in("status", statuses).eq("is_emergency", false)
      .order("created_at", { ascending: false }).order("id").range(offset, offset + limit - 1);
    if (scope.kind === "personal") query = query.eq("agent_key", scope.key);
    const { data, count, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error("Leave plan could not be verified. Please retry.");
    return { rows: data, total: count };
  }, (row) => typeof row.id === "string" && typeof row.agent_key === "string" &&
    (scope.kind !== "personal" || row.agent_key === scope.key) &&
    statuses.includes(row.status) && row.is_emergency === false && Array.isArray(row.dates));

  return rows.map((row) => ({
    id: row.id,
    agentKey: row.agent_key,
    agentName: row.agent_name,
    dates: row.dates,
    status: row.status as LeavePlanRow["status"],
    isEmergency: row.is_emergency,
  }));
}
