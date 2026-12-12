import { knownFeedbackEstate } from '../../../shared/lib/sveEstate.ts';

export function bookedDayReportEstate(site?: string | null): string | null {
  return knownFeedbackEstate(site) ?? null;
}

type EstateEntry = { siteVisitId: string; bookedEstate?: string | null };
export function dayReportEstateHeading(entries: EstateEntry[]): string {
  const names = new Set(entries.flatMap(({ bookedEstate }) => bookedEstate ? [bookedEstate] : []));
  const unconfirmed = entries.some(entry => !entry.bookedEstate);
  if (!names.size) return 'Estate not confirmed';
  const heading = names.size > 1 ? 'Multiple estates' : [...names][0];
  return unconfirmed ? `${heading} (some unconfirmed)` : heading;
}

export function sameDayReportEstates(previous: EstateEntry[], current: EstateEntry[]): boolean {
  if (previous.length !== current.length) return false;
  const byVisit = new Map(previous.map(entry => [entry.siteVisitId, entry.bookedEstate]));
  if (byVisit.size !== previous.length) return false;
  for (const entry of current) {
    if (!byVisit.has(entry.siteVisitId) || byVisit.get(entry.siteVisitId) !== entry.bookedEstate) return false;
    byVisit.delete(entry.siteVisitId);
  }
  return byVisit.size === 0;
}
