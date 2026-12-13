import type { SupabaseClient } from "@supabase/supabase-js";

import { mapAllocationRequestRow } from "../../../data/mappers";
import { readCompleteRows } from "../../../shared/lib/scopedEngagementRead";
import type { AllocationRequest } from "../../../types/domain";

const statuses = new Set<string>(["Pending", "Awaiting Authorization", "Allocated", "Cancelled"]);

export async function readAllocationQueue(client: SupabaseClient, signal: AbortSignal, leadId?: string) {
  const rows = await readCompleteRows<Record<string, unknown> & { id: string }>(async (offset, limit) => {
    signal.throwIfAborted();
    let query = client.from("allocation_requests")
      .select("*,allocation_lead:leads!allocation_requests_lead_id_fkey(deleted_at)", { count: "exact" });
    if (leadId) query = query.eq("lead_id", leadId);
    const { data, count, error } = await query.order("created_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false }).range(offset, offset + limit - 1).abortSignal(signal);
    if (error || !Array.isArray(data)) throw new Error("Allocation requests could not be verified.");
    return { rows: data, total: count };
  }, (row) => typeof row.status === "string" && statuses.has(row.status) &&
    typeof row.lead_id === "string" && (!leadId || row.lead_id === leadId));
  return rows.map(mapAllocationRequestRow);
}

export function allocationHistory(rows: readonly AllocationRequest[]) {
  const active = rows.filter((row) => row.status !== "Cancelled");
  const allocated = active.filter((row) => row.status === "Allocated");
  const open = active.filter((row) => row.status !== "Allocated" && !row.leadUnavailable);
  return {
    active,
    allocated,
    open,
    cancelled: rows.some((row) => row.status === "Cancelled"),
    conflict: open.length > 1 || (open.length > 0 && allocated.length > 0),
  };
}

export function allocationSuggestionKey(raw: string | null, units: readonly string[], combo: readonly string[],
  reviewId: string | null = null, photoPath: string | null = null) {
  return JSON.stringify([raw, units, combo, reviewId, photoPath]);
}
