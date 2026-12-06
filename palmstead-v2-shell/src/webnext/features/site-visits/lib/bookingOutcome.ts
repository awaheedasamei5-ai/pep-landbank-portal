// A validation/permission rejection is safe to correct and retry. Anything
// without a definitive rollback response might have committed before the
// browser lost the reply and must not prompt a blind second submission.
export function canRetryRejectedVisitBooking(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && /^(?:22...|23...|28...|42...|P0001|PGRST301)$/.test(code);
}

type BookingFacts = { name: string; site: string; visitDate: string; leadId?: string | null };
type SavedBooking = BookingFacts & { id: string; agentKey: string };

export function isMatchingSavedVisit(
  visit: SavedBooking | null | undefined,
  input: BookingFacts,
  agentKey: string,
  requireLead: boolean,
): boolean {
  return !!visit?.id && !!agentKey && visit.agentKey === agentKey &&
    visit.visitDate === input.visitDate && visit.name === input.name && visit.site === input.site &&
    (!input.leadId || visit.leadId === input.leadId) && (!requireLead || !!visit.leadId);
}
