import { isCatalogVisitInterest } from './catalogVisitInterest.ts';
import { directoryPersonKey } from '../../clients/lib/groupClients.ts';
import { siteVisitClockValue } from './rescheduleVisit.ts';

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

type BookingFacts = {
  name: string; site: string; visitDate: string; contact: string;
  visitTime?: string | null; transport?: string | null; pickup?: string | null;
  plot?: string | null; leadId?: string | null; clientPool?: BookingClientPool | 'unknown';
};
type SavedBooking = BookingFacts & { id: string; agentKey: string };

// The atomic create-with-lead RPC trims names/contacts and converts empty
// optional fields to null. Compare the full reviewed phone, not a suffix;
// only known equivalent Ghana/international formats may differ in spelling.
function sameContact(saved: string, reviewed: string): boolean {
  if (typeof saved !== 'string' || typeof reviewed !== 'string' || !saved.trim() || !reviewed.trim()) return false;
  if (saved.trim() === reviewed.trim()) return true;
  const a = directoryPersonKey('visit contact', saved);
  return !!a && a === directoryPersonKey('visit contact', reviewed);
}

function sameOptionalText(saved: string | null | undefined, reviewed: string | null | undefined, caseInsensitive = false): boolean {
  if (saved != null && typeof saved !== 'string' || reviewed != null && typeof reviewed !== 'string') return false;
  const a = (saved ?? '').trim(), b = (reviewed ?? '').trim();
  return caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function sameVisitTime(saved: string | null | undefined, reviewed: string | null | undefined): boolean {
  if (saved != null && typeof saved !== 'string' || reviewed != null && typeof reviewed !== 'string') return false;
  if (!(saved ?? '').trim() && !(reviewed ?? '').trim()) return true;
  const slot = siteVisitClockValue(saved ?? null);
  return !!slot && slot === siteVisitClockValue(reviewed ?? null);
}

export function isMatchingSavedVisit(
  visit: SavedBooking | null | undefined,
  input: BookingFacts,
  agentKey: string,
  requireLead: boolean,
): boolean {
  return !!visit?.id && !!agentKey && visit.agentKey === agentKey &&
    visit.visitDate === input.visitDate && typeof visit.name === 'string' &&
    visit.name.trim() === input.name.trim() && visit.site === input.site &&
    sameContact(visit.contact, input.contact) &&
    sameVisitTime(visit.visitTime, input.visitTime) &&
    sameOptionalText(visit.transport, input.transport, true) &&
    sameOptionalText(visit.pickup, input.pickup) &&
    (!isCatalogVisitInterest(input.plot ?? null) || visit.plot === input.plot) &&
    (!input.clientPool || visit.clientPool === input.clientPool) &&
    (input.leadId ? visit.leadId === input.leadId : requireLead ? !!visit.leadId : !visit.leadId);
}
