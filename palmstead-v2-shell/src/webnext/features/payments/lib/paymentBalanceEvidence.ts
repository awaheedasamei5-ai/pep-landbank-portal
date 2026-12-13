import type { Payment } from "../../../types/domain";

export function isLedgerApproved(payment: Pick<Payment, "status">): boolean {
  return (payment.status ?? "approved") === "approved";
}

export function approvedEntriesByLead<T extends Pick<Payment, "leadId" | "status">>(payments: readonly T[]) {
  const entries = new Map<string, T[]>();
  for (const payment of payments) {
    if (!isLedgerApproved(payment)) continue;
    const group = entries.get(payment.leadId);
    if (group) group.push(payment);
    else entries.set(payment.leadId, [payment]);
  }
  return entries;
}

export function comparePaidBalance(recorded: number, approved: readonly { amount: number }[]) {
  const recordedMinor = Math.round(recorded * 100);
  let approvedMinor = 0;
  if (!Number.isSafeInteger(recordedMinor)) return null;
  for (const { amount } of approved) {
    const minor = Math.round(amount * 100);
    if (!Number.isSafeInteger(minor) || !Number.isSafeInteger(approvedMinor + minor)) return null;
    approvedMinor += minor;
  }
  const difference = recordedMinor - approvedMinor;
  if (!Number.isSafeInteger(difference)) return null;
  return { approvedTotal: approvedMinor / 100, difference: difference / 100 };
}
