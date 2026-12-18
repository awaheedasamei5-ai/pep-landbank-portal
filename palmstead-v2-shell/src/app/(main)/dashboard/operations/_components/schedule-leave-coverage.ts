type ScheduledAssignment = { status: string; assignedTo?: string | null; date: string };

/** Only classify visible open work for the same employee whose leave was verified. */
export function needsApprovedLeaveCoverage(
  task: ScheduledAssignment,
  staffKey: string | undefined,
  approvedDates: ReadonlySet<string> | undefined,
  canReviewCoverage: boolean,
): boolean {
  return Boolean(canReviewCoverage && staffKey && task.assignedTo === staffKey &&
    task.status === "open" && approvedDates?.has(task.date));
}
