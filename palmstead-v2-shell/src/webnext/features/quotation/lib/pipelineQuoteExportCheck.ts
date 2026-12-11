import { friendlyErrorObj } from '../../../shared/lib/friendlyError';
import type { Lead } from '../../../types/domain';
import type { QuotationTotals } from './quotationLogic';
import { assertNewQuotationReconciles } from './quotationExportCheck';

export function assertPipelineQuoteExportSafe(lead: Lead, totals: QuotationTotals) {
  // A present stored amount is more authoritative than a current rate, but
  // the gap between stored net and grand is not proof of historical interest.
  // Never print an invented charge just to make a reconstructed PDF balance.
  if (totals.planMonths > 0 && lead.netTotal != null && lead.grandTotal != null &&
      Math.round(totals.net * 100) + Math.round(totals.interestTotal * 100) !== Math.round(lead.grandTotal * 100)) {
    throw friendlyErrorObj('Current interest settings do not match this deal’s saved totals. Open the original from Documents if it is available, or ask Management to confirm the terms.');
  }
  try {
    assertNewQuotationReconciles(totals);
  } catch {
    throw friendlyErrorObj('This deal’s prices or payment schedule do not reconcile. Open the original from Documents if it is available, or ask Management to confirm the terms.');
  }
}
