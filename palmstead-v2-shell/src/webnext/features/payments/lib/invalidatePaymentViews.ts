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
  return Promise.all([
    invalidatePrefixes(qc, ['payments', 'finance-overview', 'finance-lead-search', 'report-payments', 'payment-correction-links', 'data-check-financial']),
    // The Vision Home charts and receipt checks use independent, scoped caches.
    invalidatePrefixes(qc, ['vision-home-payments-received', 'vision-home-sales', 'vision-home-fully-paid-receipts']),
    qc.invalidateQueries({
      queryKey: ['homeInsight'],
      predicate: (query) => ['leads', 'outstanding', 'fully-paid'].includes(String(query.queryKey[1])),
    }),
    qc.invalidateQueries({
      queryKey: ['homeOverview'],
      predicate: (query) => query.queryKey[3] === 'collections' || query.queryKey[3] === 'leads',
    }),
  ]).then(() => undefined);
}

export function invalidatePostedPaymentViews(qc: QueryClient): Promise<void> {
  return Promise.all([
    invalidatePaymentLinkedPipeline(qc),
    invalidatePaymentEvidence(qc),
  ]).then(() => undefined);
}

/** Refresh the affected client's already-authorized history, not cash KPIs. */
export function invalidateClientPaymentHistory(qc: QueryClient, leadId: string): Promise<void> {
  if (!leadId) return Promise.resolve();
  return qc.invalidateQueries({
    predicate: ({ queryKey: key }) => {
      if (key[0] !== 'payments') return false;
      if (key[1] === 'client360') return Array.isArray(key[5]) && key[5].includes(leadId);
      return key[1] === leadId;
    },
  });
}

type StatusChange = { eventType?: string; new?: { status?: unknown; lead_id?: unknown }; old?: { status?: unknown; lead_id?: unknown } };
const isUnposted = (status: unknown) =>
  status === 'pending' || status === 'needs_correction' || status === 'declined';

export function paymentChangeLead(change: StatusChange | undefined) {
  const id = change?.new?.lead_id;
  return typeof id === 'string' && id.trim() ? id : null;
}

/** Only skip financial refresh if the event proves no posted state was involved. */
export function isUnpostedPaymentChange(change: StatusChange | undefined) {
  if (!change || !isUnposted(change.new?.status)) return false;
  return change.eventType === 'INSERT' || (change.eventType === 'UPDATE' && isUnposted(change.old?.status)
    && change.old?.lead_id === change.new?.lead_id);
}
