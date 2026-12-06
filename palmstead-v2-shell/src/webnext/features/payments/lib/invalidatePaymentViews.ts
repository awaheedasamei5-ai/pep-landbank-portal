import type { QueryClient } from '@tanstack/react-query';
import { invalidateLeadRegisters } from '../../pipeline/lib/invalidateLeadRegisters';

function invalidatePrefixes(qc: QueryClient, prefixes: readonly string[]): Promise<void> {
  return Promise.all(prefixes.map((prefix) => qc.invalidateQueries({ queryKey: [prefix] }))).then(() => undefined);
}

/** These projections use the saved lead balance or include lead ownership.
 * Mark them stale; each mounted view refetches through its existing scope.
 */
export function invalidatePaymentLinkedPipeline(qc: QueryClient): Promise<void> {
  return Promise.all([
    invalidateLeadRegisters(qc),
    invalidatePrefixes(qc, ['lead', 'pipelineSummary', 'managerOverview', 'reportsLeads', 'salesReportData']),
  ]).then(() => undefined);
}

/** Cash evidence and aggregates are separate queries from the lead balance. */
export function invalidatePaymentEvidence(qc: QueryClient): Promise<void> {
  return invalidatePrefixes(qc, [
    'payments', 'finance-overview', 'finance-lead-search', 'report-payments',
  ]);
}

export function invalidatePostedPaymentViews(qc: QueryClient): Promise<void> {
  return Promise.all([
    invalidatePaymentLinkedPipeline(qc),
    invalidatePaymentEvidence(qc),
  ]).then(() => undefined);
}
