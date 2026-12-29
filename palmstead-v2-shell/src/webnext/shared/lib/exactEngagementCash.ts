// The approved ledger reconciles in pesewas. Keep period totals and the
// corresponding drill-down amounts in those same units, not whole cedis.
export function sumEngagementCashPesewas(rows: readonly { amount: number }[]): number | null {
  let total = 0;
  let magnitude = 0;
  for (const { amount } of rows) {
    const pesewas = Math.round(amount * 100);
    if (!Number.isSafeInteger(pesewas) || amount !== pesewas / 100 || !Number.isSafeInteger(magnitude + Math.abs(pesewas))) return null;
    magnitude += Math.abs(pesewas);
    total += pesewas;
  }
  return total;
}

export function formatEngagementCash(pesewas: number): string {
  if (!Number.isSafeInteger(pesewas)) return "—";
  const magnitude = Math.abs(pesewas);
  const cedis = Math.floor(magnitude / 100).toLocaleString("en-US");
  return `GHS ${pesewas < 0 ? "-" : ""}${cedis}.${String(magnitude % 100).padStart(2, "0")}`;
}
