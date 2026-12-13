import type { SupabaseClient } from "@supabase/supabase-js";

type Viewer = { active: boolean; role: "agent" | "manager"; staffKey: string };
export type FullyPaidCandidate = { id: string; total: number | string; recordedPaid: number | string };
type ReceiptRow = {
  id: string;
  lead_id: string;
  amount: number | string;
  leads: { agent_key: string; grand_total: number | string; amt_paid: number | string };
};

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const maxCandidates = 240;
const batchSize = 40;
const pageSize = 200;
const maxReceipts = 4000;

export class FullyPaidVerificationError extends Error {
  constructor(public readonly reason: "read" | "reconciliation") {
    super(reason === "read" ? "Paid-in-full receipts are unavailable." : "Paid-in-full receipts require reconciliation.");
  }
}

function minorUnits(value: unknown): number {
  if (typeof value !== "number" && typeof value !== "string") throw new FullyPaidVerificationError("reconciliation");
  const match = /^(-?)(\d+)(?:\.(\d{1,2})0*)?$/.exec(String(value).trim());
  if (!match) throw new FullyPaidVerificationError("reconciliation");
  const pesewas = (Number(match[2]) * 100 + Number((match[3] ?? "").padEnd(2, "0"))) * (match[1] ? -1 : 1);
  if (!Number.isSafeInteger(pesewas)) throw new FullyPaidVerificationError("reconciliation");
  return pesewas;
}

function safeAdd(a: number, b: number): number {
  const result = a + b;
  if (!Number.isSafeInteger(result)) throw new FullyPaidVerificationError("read");
  return result;
}

/** Net approved receipts for current paid-in-full leads, not the amount keyed into a Lead. */
export async function readVisionFullyPaid(
  client: SupabaseClient, viewer: Viewer, candidates: readonly FullyPaidCandidate[], signal: AbortSignal,
): Promise<number> {
  if (!viewer.active || !viewer.staffKey?.trim() || viewer.staffKey === "company"
    || (viewer.role !== "agent" && viewer.role !== "manager") || candidates.length > maxCandidates) {
    throw new FullyPaidVerificationError("read");
  }
  signal.throwIfAborted();
  const expected = new Map<string, { contract: number; paid: number }>();
  for (const candidate of candidates) {
    const contract = minorUnits(candidate.total);
    const paid = minorUnits(candidate.recordedPaid);
    if (!uuid.test(candidate.id) || expected.has(candidate.id) || contract <= 0 || paid < contract) {
      throw new FullyPaidVerificationError("reconciliation");
    }
    expected.set(candidate.id, { contract, paid });
  }
  if (candidates.length === 0) return 0;
  const seen = new Set<string>();
  const collected = new Map<string, number>();
  let authorizedCount = 0;
  const ids = [...expected.keys()];
  for (let at = 0; at < ids.length; at += batchSize) {
    const batch = ids.slice(at, at + batchSize);
    const batchIds = new Set(batch);
    let total: number | undefined;
    for (let offset = 0; ; offset += pageSize) {
      signal.throwIfAborted();
      const query = client.from("payments")
        .select("id,lead_id,amount,leads!inner(agent_key,grand_total,amt_paid)", { count: "exact" })
        .eq("status", "approved").is("voided_at", null)
        .in("lead_id", batch).is("leads.deleted_at", null);
      // Scope to the current linked owner's lead, not the receipt's original logger.
      if (viewer.role === "agent") query.eq("leads.agent_key", viewer.staffKey);
      const { data, count, error } = await query.order("id").range(offset, offset + pageSize - 1).abortSignal(signal);
      signal.throwIfAborted();
      if (error || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0 ||
        (total !== undefined && count !== total) || !Array.isArray(data) ||
        data.length !== Math.min(pageSize, count - offset)) throw new FullyPaidVerificationError("read");
      if (total === undefined) {
        authorizedCount += count;
        if (authorizedCount > maxReceipts) throw new FullyPaidVerificationError("read");
      }
      total = count;
      for (const raw of data) {
        // Supabase untyped client cannot infer the to-one lead relation; validate it from the payload.
        const row = raw as unknown as Partial<ReceiptRow> | null;
        if (!row || typeof row.id !== "string" || !uuid.test(row.id) || seen.has(row.id) ||
          typeof row.lead_id !== "string" || !batchIds.has(row.lead_id) || !row.leads ||
          (viewer.role === "agent" && row.leads.agent_key !== viewer.staffKey)) {
          throw new FullyPaidVerificationError("read");
        }
        const expectedLead = expected.get(row.lead_id)!;
        if (minorUnits(row.leads.grand_total) !== expectedLead.contract || minorUnits(row.leads.amt_paid) !== expectedLead.paid) {
          throw new FullyPaidVerificationError("reconciliation");
        }
        seen.add(row.id);
        collected.set(row.lead_id, safeAdd(collected.get(row.lead_id) ?? 0, minorUnits(row.amount)));
      }
      if (offset + data.length === total) break;
    }
  }
  let net = 0;
  for (const [id, lead] of expected) {
    const actual = collected.get(id);
    // A hidden receipt, legacy seeded balance, subsequent void, or stale
    // candidate snapshot must not turn into a plausible but false amount.
    if (actual === undefined || actual < lead.contract || actual !== lead.paid) {
      throw new FullyPaidVerificationError("reconciliation");
    }
    net = safeAdd(net, actual);
  }
  return net / 100;
}
