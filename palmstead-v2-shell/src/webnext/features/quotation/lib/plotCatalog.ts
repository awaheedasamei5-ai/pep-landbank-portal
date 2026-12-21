import type { Config } from '../../../types/domain';
import { computeQuotationTotals, type QuoteDiscountOverride } from './quotationLogic';

import { cashCatalogPrice, type CashPlotSize } from '../../../shared/lib/plotSizeCatalog';
export { CASH_PLOT_SIZES, type CashPlotSize } from '../../../shared/lib/plotSizeCatalog';

export function computeCatalogCashQuote(config: Config, size: CashPlotSize, quantity: number, discount: QuoteDiscountOverride = null) {
  if (!Number.isSafeInteger(quantity) || quantity < 1) throw new RangeError('Enter a whole number of plots.');
  // The existing calculator already rounds cash and applies optional quote-specific discounts.
  // No inherited Full Plot discount, financing surcharge, or area multiplier applies to these sizes.
  return computeQuotationTotals({ ...config, fullPrice: cashCatalogPrice(size, config), fullDiscount: 0 }, 'Full Plot', quantity, 'Full Payment', false, null, discount);
}
