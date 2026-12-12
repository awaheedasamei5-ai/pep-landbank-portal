import type { SiteVisit, SveDayReportEntry } from '../../../types/domain';

import { bookedDayReportEstate } from './dayReportEstate.ts';

type VisitIdentity = Pick<SiteVisit, 'id' | 'name' | 'contact' | 'site'>;

// A draft is a working view of the current bookings. Preserve the manager's
// work, but take names, contact details and new survey submissions from the
// source records. A published report stays a historical snapshot instead.
export function reconcileDayEntries(
  existing: SveDayReportEntry[],
  visits: VisitIdentity[],
  submissionByVisitId: Record<string, string | null>,
): SveDayReportEntry[] {
  const previous = new Map(existing.map((entry) => [entry.siteVisitId, entry]));
  return visits.map((visit) => {
    const saved = previous.get(visit.id);
    const submissionId = submissionByVisitId[visit.id] ?? null;
    return {
      siteVisitId: visit.id,
      bookedEstate: bookedDayReportEstate(visit.site),
      clientName: visit.name,
      clientContact: visit.contact,
      submissionId,
      aiFeedbackSummary: saved?.submissionId === submissionId ? saved.aiFeedbackSummary : null,
      managerReview: saved?.managerReview ?? null,
      managerNotesAi: saved?.managerNotesAi ?? null,
      noShowFollowUp: saved?.noShowFollowUp ?? null,
    };
  });
}
