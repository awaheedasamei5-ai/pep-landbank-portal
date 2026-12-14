export const homeUpcomingVisitsHref = "/dashboard/site-visits?view=upcoming-week";

export function homeUpcomingVisitsWindow(today: string) {
  const start = new Date(today + "T00:00:00Z");
  return { start: today, until: new Date(start.getTime() + 6 * 86_400_000).toISOString().slice(0, 10) };
}

export type UpcomingVisitScope = { start: string; until: string; staffKey: string | null };

type Visit = { agentKey: string; visitDate: string; status?: string; deletedAt: string | null; attended: boolean | null };

export function isUpcomingRegisterVisit(visit: Visit, start: string, week?: Pick<UpcomingVisitScope, "until" | "staffKey">) {
  return !visit.deletedAt && visit.attended === null && visit.status?.toLowerCase() !== "cancelled"
    && visit.visitDate >= start && (!week || (visit.visitDate <= week.until
      && (week.staffKey === null || visit.agentKey === week.staffKey)));
}
