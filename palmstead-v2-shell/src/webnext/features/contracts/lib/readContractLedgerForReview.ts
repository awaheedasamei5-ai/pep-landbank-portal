import type { SupabaseClient } from "@supabase/supabase-js";
import type { ContractLedgerRow, ContractLedgerSnapshot } from "./contractPaymentBasis";

const PAGE = 250;
const MAX_APPROVED_ROWS = 5000;

const unverified = () => new Error("Finance payments could not be verified. Review the client ledger before continuing.");

type RawPayment = {
  id: string;
  lead_id: string;
  amount: string | number;
  status: string;
  voided_at: string | null;
};

async function readScope(client: SupabaseClient, leadId: string) {
  const [viewer, lead] = await Promise.all([
    client.rpc("my_key"),
    client.from("leads").select("id,agent_key,amt_paid").eq("id", leadId).is("deleted_at", null).maybeSingle(),
  ]);
  if (viewer.error || typeof viewer.data !== "string" || !viewer.data || lead.error || !lead.data
    || lead.data.id !== leadId || typeof lead.data.agent_key !== "string"
    || !(typeof lead.data.amt_paid === "number" || typeof lead.data.amt_paid === "string")) {
    throw unverified();
  }
  if (lead.data.agent_key !== viewer.data) {
    const wider = await client.rpc("has_permission", { p_key: "payments.view_all" });
    if (wider.error || wider.data !== true) throw unverified();
  }
  return { viewer: viewer.data, owner: lead.data.agent_key, paid: lead.data.amt_paid as string | number };
}

async function readAllApproved(client: SupabaseClient, leadId: string): Promise<ContractLedgerRow[]> {
  const rows: ContractLedgerRow[] = [];
  let expected: number | undefined;
  for (let offset = 0; ; offset += PAGE) {
    const { data, count, error } = await client.from("payments")
      .select("id,lead_id,amount,status,voided_at", { count: "exact" })
      .eq("lead_id", leadId).eq("status", "approved").order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error || count == null || !Number.isSafeInteger(count) || count < 0 || count > MAX_APPROVED_ROWS
      || (expected !== undefined && count !== expected) || !Array.isArray(data)) throw unverified();
    expected = count;
    if (data.length !== Math.min(PAGE, count - offset)) throw unverified();
    for (const raw of data as RawPayment[]) {
      if (typeof raw.id !== "string" || !raw.id || raw.lead_id !== leadId || raw.status !== "approved" || raw.voided_at
        || (typeof raw.amount !== "string" && typeof raw.amount !== "number")) throw unverified();
      rows.push({ id: raw.id, leadId: raw.lead_id, amount: raw.amount, status: raw.status, voidedAt: raw.voided_at });
    }
    if (rows.length === count) break;
  }
  if (new Set(rows.map((row) => row.id)).size !== rows.length) throw unverified();
  return rows;
}

/**
 * Reconciles two scoped reads for preview/review. No writes, no proof or client
 * PII reads, no reliance on the cached Lead browser object. This is NOT an
 * atomic contract issuance guard: a write may occur after the second read.
 */
export async function readContractLedgerForReview(client: SupabaseClient, leadId: string): Promise<ContractLedgerSnapshot> {
  if (!leadId) throw unverified();
  const before = await readScope(client, leadId);
  const first = await readAllApproved(client, leadId);
  const second = await readAllApproved(client, leadId);
  const after = await readScope(client, leadId);
  if (before.viewer !== after.viewer || before.owner !== after.owner || before.paid !== after.paid
    || JSON.stringify(first) !== JSON.stringify(second)) throw unverified();

  return { leadId, completeness: "verified", rows: second, leadPaidTotal: after.paid, checkedAt: new Date().toISOString() };
}
