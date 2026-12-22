type ApprovalRecovery = "approved" | "pending" | "changed" | "unknown";

type ApprovalRead = {
  data: { id?: unknown; lead_id?: unknown; status?: unknown } | null;
  error: unknown;
};

/** Recover an observed state, never infer an approval or post a second time. */
export async function checkPaymentApproval(
  payment: { id: string; leadId: string },
  read: (id: string, leadId: string) => PromiseLike<ApprovalRead>,
): Promise<ApprovalRecovery> {
  if (!payment.id || !payment.leadId) return "unknown";
  try {
    const { data, error } = await read(payment.id, payment.leadId);
    if (error || data?.id !== payment.id || data.lead_id !== payment.leadId) return "unknown";
    if (data.status === "approved" || data.status === "pending") return data.status;
    if (data.status === "voided" || data.status === "declined" || data.status === "needs_correction") return "changed";
    return "unknown";
  } catch {
    return "unknown";
  }
}
