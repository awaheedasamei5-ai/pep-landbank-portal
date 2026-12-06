// These helpers format existing rollups. They do not change the Pipeline's
// financial calculations or turn unavailable data into a zero balance.
const amountFormat = new Intl.NumberFormat('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percentFormat = new Intl.NumberFormat('en-GH', { maximumFractionDigits: 1, style: 'percent' });

export function formatPipelineAmount(amount: number): string {
  return Number.isFinite(amount) ? amountFormat.format(amount) : '—';
}

export function collectionCoverage(collected: number, pipelineValue: number): { label: string; fraction: number } | null {
  if (!Number.isFinite(collected) || !Number.isFinite(pipelineValue) || collected < 0 || pipelineValue <= 0) return null;
  const ratio = collected / pipelineValue;
  if (!Number.isFinite(ratio)) return null;
  // Do not visually label a genuine shortfall as 100%, even if it rounds to 100%.
  const label = ratio < 1 && ratio >= 0.9995 ? '<100%' : ratio > 0 && ratio < 0.0005 ? '<0.1%' : percentFormat.format(ratio);
  return { label, fraction: Math.min(ratio, 1) };
}
