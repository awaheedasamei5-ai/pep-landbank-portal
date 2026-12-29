import type { SupabaseClient } from "@supabase/supabase-js";

import { mapLeadRow, mapPaymentRow } from "../../../data/mappers";
import { readCompleteRows, readForLeadIds } from "../../../shared/lib/scopedEngagementRead";

type Identified = Record<string, unknown> & { id: string };

export async function readPaymentsForVisibleLeads(client: SupabaseClient, leadIds: readonly string[], signal: AbortSignal) {
  const rows = await readForLeadIds(leadIds, (ids) => {
    const inScope = new Set(ids);
    return readCompleteRows<Identified>(async (offset, limit) => {
      signal.throwIfAborted();
      const { data, error, count } = await client.from("payments")
        .select("id,lead_id,agent_key,amount,payment_date,client_name,payment_method,note,status,decided_by,decided_by_name,decided_at,paid_after_approval,balance_after_approval,contract_total_at_approval,approval_snapshot_is_legacy,receipt_number,void_reason,receipt_proof_path,reference_number,correction_reason", { count: "exact" })
        .in("lead_id", ids).order("id").range(offset, offset + limit - 1).abortSignal(signal);
      signal.throwIfAborted();
      if (error || !Array.isArray(data)) throw new Error("The complete payment history could not be verified.");
      return { rows: data, total: count };
    }, (row) => typeof row.id === "string" && typeof row.lead_id === "string" && inScope.has(row.lead_id));
  });
  signal.throwIfAborted();
  return rows.map(mapPaymentRow);
}

export async function readDataCheckFinancialInputs(
  client: SupabaseClient,
  ownerKey: string | null,
  signal: AbortSignal,
) {
  if (ownerKey === null) {
    const { data, error } = await client.rpc("has_permission", { p_key: "payments.view_all" });
    if (error || data !== true) throw new Error("Company-wide payment access could not be verified.");
  }
  const rows = await readCompleteRows<Identified>(async (offset, limit) => {
    signal.throwIfAborted();
    let query = client.from("leads").select("*", { count: "exact" }).is("deleted_at", null);
    if (ownerKey !== null) query = query.eq("agent_key", ownerKey);
    const { data, error, count } = await query.order("id").range(offset, offset + limit - 1).abortSignal(signal);
    if (error || !Array.isArray(data)) throw new Error("The complete lead register could not be verified.");
    return { rows: data, total: count };
  }, (row) => row.deleted_at == null && (ownerKey === null || row.agent_key === ownerKey));

  const leads = rows.map(mapLeadRow);
  const payments = await readPaymentsForVisibleLeads(client, leads.map((lead) => lead.id), signal);
  return { leads, payments };
}
