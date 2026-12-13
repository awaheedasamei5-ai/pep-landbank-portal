export const PAYMENT_LEDGER_PAGE_SIZE = 50;

export function paymentLedgerRange(page: number) {
  const from = page * PAYMENT_LEDGER_PAGE_SIZE;
  return { from, to: from + PAYMENT_LEDGER_PAGE_SIZE - 1 };
}

export function verifyPaymentLedgerPage<T extends { id: string }>(
  rows: readonly T[],
  total: number | null,
  page: number,
): number {
  const { from } = paymentLedgerRange(page);
  if (total == null || !Number.isSafeInteger(total) || total < 0 ||
    rows.length !== Math.min(PAYMENT_LEDGER_PAGE_SIZE, Math.max(total - from, 0)) ||
    rows.some((row) => !row.id) || new Set(rows.map((row) => row.id)).size !== rows.length) {
    throw new Error("The complete page of payment records could not be verified.");
  }
  return total;
}
