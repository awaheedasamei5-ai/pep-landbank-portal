import type { SupabaseClient } from "@supabase/supabase-js";

import { mapActivityLogRow } from "../../../data/mappers";
import { readCompleteRows } from "../../../shared/lib/scopedEngagementRead";

type ActivityRow = Record<string, unknown> & { id: string };

// Keep all existing ActivityLogEntry fields used by Pipeline Activity,
// Client Detail and client dossier PDF. Never fetch another lead's rows
// or expose future columns via select("*").
export const LEAD_ACTIVITY_COLUMNS = "id,agent_key,agent_name,client,action,detail,note,method,follow,outcome,call_started_at,call_ended_at,created_at,lead_id";

export async function readLeadActivity(client: SupabaseClient, leadId: string, signal?: AbortSignal) {
  if (!leadId) throw new Error("Select a client record before reading activity.");
  const rows = await readCompleteRows<ActivityRow>(async (offset, limit) => {
    signal?.throwIfAborted();
    const query = client.from("activity_log")
      .select(LEAD_ACTIVITY_COLUMNS, { count: "exact" })
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .order("id")
      .range(offset, offset + limit - 1);
    const { data, error, count } = await (signal ? query.abortSignal(signal) : query);
    signal?.throwIfAborted();
    if (error || !Array.isArray(data)) throw new Error("The complete client activity could not be loaded. Please retry.");
    return { rows: data, total: count };
  }, (row) => typeof row.id === "string" && row.lead_id === leadId);
  return rows.map(mapActivityLogRow);
}
