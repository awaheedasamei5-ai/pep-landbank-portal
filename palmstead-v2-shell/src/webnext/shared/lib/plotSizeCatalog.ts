/** Quoted sizes and cash list prices for Royal Palm and Nova Royale.
 * These are product options, not evidence of surveyed or available stock.
 */
export const CASH_PLOT_SIZES = {
  '70x70': { label: '70 × 70 ft', pdfLabel: '70 x 70 ft', widthFt: 70, lengthFt: 70, unitPrice: 33_600 },
  '100x100': { label: '100 × 100 ft', pdfLabel: '100 x 100 ft', widthFt: 100, lengthFt: 100, unitPrice: 69_000 },
} as const;

export type CashPlotSize = keyof typeof CASH_PLOT_SIZES;

export function isCashPlotSize(value: unknown): value is CashPlotSize {
  return typeof value === 'string' && Object.hasOwn(CASH_PLOT_SIZES, value);
}

export type CatalogPlotPrices = { plotPrice70x70?: number | null; plotPrice100x100?: number | null };

export function cashCatalogPrice(size: CashPlotSize, pricing?: CatalogPlotPrices) {
  const saved = size === '70x70' ? pricing?.plotPrice70x70 : pricing?.plotPrice100x100;
  return saved ?? CASH_PLOT_SIZES[size].unitPrice;
}

export function isValidCatalogPrice(input: string) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(input.trim())) return false;
  const amount = Number(input);
  return amount > 0 && amount <= 999_999_999.99;
}

export function commercialEstateName(key: 'royal-palm' | 'nova-royal') {
  return key === 'nova-royal' ? 'Nova Royale Enclave' : 'Royal Palm Enclave';
}
