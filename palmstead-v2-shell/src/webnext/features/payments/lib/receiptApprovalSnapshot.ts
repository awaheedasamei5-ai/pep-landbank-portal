import type { SupabaseClient } from "@supabase/supabase-js";

import type { Payment } from "../../../types/domain";

export function receiptBalanceSnapshot(payment: Pick<Payment,
  "approvalSnapshotIsLegacy" | "paidAfterApproval" | "balanceAfterApproval" | "contractTotalAtApproval"
>) {
  const exact = payment.approvalSnapshotIsLegacy === false &&
    payment.paidAfterApproval != null && Number.isFinite(payment.paidAfterApproval) &&
    payment.balanceAfterApproval != null && Number.isFinite(payment.balanceAfterApproval) &&
    payment.contractTotalAtApproval != null && Number.isFinite(payment.contractTotalAtApproval);
  return {
    paidAsOf: exact ? payment.paidAfterApproval : null,
    balanceAsOf: exact ? payment.balanceAfterApproval : null,
    contractTotalAsOf: exact ? payment.contractTotalAtApproval : null,
  };
}

export async function readReceiptApprovalHistory(
  client: SupabaseClient,
  payment: Pick<Payment, "id" | "leadId" | "paidAfterApproval" | "approvalSnapshotIsLegacy">,
  receiptNumber: string,
): Promise<Payment[] | null> {
  if (payment.approvalSnapshotIsLegacy !== false || payment.paidAfterApproval == null || !payment.leadId) return null;
  const { data, error } = await client.from("finance_receipt_approval_history")
    .select("payments").eq("payment_id", payment.id).maybeSingle();
  if (error) throw error;
  if (!Array.isArray(data?.payments) || !data.payments.length) return null;

  const seen = new Set<string>();
  const rows: Payment[] = [];
  let totalMinor = 0;
  for (const item of data.payments) {
    if (!item || typeof item.id !== "string" || seen.has(item.id) ||
        typeof item.amount !== "number" || !Number.isFinite(item.amount) || item.amount < 0) return null;
    seen.add(item.id);
    totalMinor += Math.round(item.amount * 100);
    rows.push({
      id: item.id,
      leadId: payment.leadId,
      agentKey: "",
      status: "approved",
      amount: item.amount,
      date: typeof item.payment_date === "string" ? item.payment_date : "",
      paymentMethod: typeof item.payment_method === "string" ? item.payment_method as Payment["paymentMethod"] : undefined,
      referenceNumber: typeof item.reference_number === "string" ? item.reference_number : undefined,
      receiptNumber: item.id === payment.id ? receiptNumber :
        typeof item.receipt_number === "string" ? item.receipt_number : null,
    });
  }
  return seen.has(payment.id) && Number.isSafeInteger(totalMinor) &&
    totalMinor === Math.round(payment.paidAfterApproval * 100) ? rows : null;
}
