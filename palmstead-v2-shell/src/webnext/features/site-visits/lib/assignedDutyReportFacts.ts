export type AssignedDutyFacts = {
  dutyId: string;
  date: string;
  site: string;
  visitTime: string;
  booked: number;
  attended: number;
  didNotAttend: number;
  unconfirmed: number;
  feedbackReceived: number;
  feedbackMissing: number;
  rated: number;
  averageRating: number | null;
};

export type AssignedDutyReport =
  | { state: 'draft'; revision: number; summary: string; facts: AssignedDutyFacts; archiveId: null; archivedAt: null }
  | { state: 'archived'; revision: number; summary: string; facts: AssignedDutyFacts; archiveId: string; archivedAt: string };

export function dutyReportFeedbackLine(facts: AssignedDutyFacts): string {
  return facts.averageRating === null
    ? 'No overall ratings were submitted.'
    : `Average overall rating: ${facts.averageRating.toFixed(2)} / 5 (${facts.rated} rated).`;
}

