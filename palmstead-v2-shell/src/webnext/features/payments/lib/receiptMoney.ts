const amounts = new Intl.NumberFormat("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Receipt amounts are evidence, not rounded dashboard figures. */
export function receiptMoney(amount: number): string {
  if (!Number.isFinite(amount)) return "Not verified";
  return `GHS ${amounts.format(amount)}`;
}
