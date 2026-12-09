const paymentStatuses = {
  approved: "Approved",
  pending: "Pending",
  declined: "Declined",
  needs_correction: "Needs correction",
  voided: "Voided",
} as const;

type KnownPaymentStatus = keyof typeof paymentStatuses;

export function describePaymentStatus(value: unknown) {
  const status =
    typeof value === "string" && Object.hasOwn(paymentStatuses, value)
      ? (value as KnownPaymentStatus)
      : "unknown";
  return {
    status,
    label: status === "unknown" ? "Status not recorded" : paymentStatuses[status],
    isApproved: status === "approved",
  };
}
