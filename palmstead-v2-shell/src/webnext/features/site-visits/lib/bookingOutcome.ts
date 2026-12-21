import { isCatalogVisitInterest } from './catalogVisitInterest.ts';

export function isCompanyVisitSlotConflict(error: unknown): boolean {
  const problem = error as { code?: unknown; message?: unknown; constraint?: unknown } | null;
  const constraint = 'site_visits_company_lead_exact_slot_uidx';
  return problem?.code === '23505' && (problem.constraint === constraint ||
    (typeof problem.message === 'string' && problem.message.includes(`"${constraint}"`)));
}

// A validation/permission rejection is safe to correct and retry. Anything
// without a definitive rollback response might have committed before the
// browser lost the reply and must not prompt a blind second submission.
export function canRetryRejectedVisitBooking(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^(?:22...|23...|28...|42...|P0001|PGRST301)$/.test(code);
}

export type BookingClientPool = 'personal' | 'company' | 'unlinked';

// The verified record wins over a previous selection. Unknown/non-record
// ownership must be decided explicitly for generic bookings.
export function recordedClientPool(ownerKey: string | null | undefined, selected: BookingClientPool | null): BookingClientPool | null {
  return ownerKey ? ownerKey === 'company' ? 'company' : 'personal' : selected;
}

type BookingFacts = { name: string; site: string; visitDate: string; plot?: string | null; leadId?: string | null; clientPool?: BookingClientPool | 'unknown' };
type SavedBooking = BookingFacts & { id: string; agentKey: string };

export function isMatchingSavedVisit(
  visit: SavedBooking | null | undefined,
  input: BookingFacts,
  agentKey: string,
  requireLead: boolean,
): boolean {
  return !!visit?.id && !!agentKey && visit.agentKey === agentKey &&
    visit.visitDate === input.visitDate && visit.name === input.name && visit.site === input.site &&
    (!isCatalogVisitInterest(input.plot ?? null) || visit.plot === input.plot) &&
    (!input.clientPool || visit.clientPool === input.clientPool) &&
    (input.leadId ? visit.leadId === input.leadId : requireLead ? !!visit.leadId : !visit.leadId);
}
