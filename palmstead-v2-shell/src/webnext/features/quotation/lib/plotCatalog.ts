import type { Config } from '../../../types/domain';
import { computeQuotationTotals, type QuoteDiscountOverride } from './quotationLogic';

export const CASH_PLOT_SIZES = {
  '70x70': { label: '70 × 70 ft', pdfLabel: '70 x 70 ft', unitPrice: 33_600 },
  '100x100': { label: '100 × 100 ft', pdfLabel: '100 x 100 ft', unitPrice: 69_000 },
} as const;

export type CashPlotSize = keyof typeof CASH_PLOT_SIZES;

export function computeCatalogCashQuote(config: Config, size: CashPlotSize, quantity: number, discount: QuoteDiscountOverride = null) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError('Enter a whole number of plots.');
  // The existing calculator already rounds cash and applies optional quote-specific discounts.
  // No inherited Full Plot discount, financing surcharge, or area multiplier applies to these sizes.
  const lookup = CASH_PLOT_SIZES[size];
  return computeQuotationTotals({ ...config, fullPrice: lookup.unitPrice, fullDiscount: 0 }, 'Full Plot', quantity, 'Full Payment', false, null, discount);
}
