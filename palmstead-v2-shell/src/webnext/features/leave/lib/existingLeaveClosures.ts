import type { LeaveHoliday, LeaveRequest } from "../../../types/domain";

export function existingLeaveClosureDates(
  request: Pick<LeaveRequest, "dates" | "isEmergency" | "status">,
  closures: readonly Pick<LeaveHoliday, "holidayDate">[] | undefined,
): string[] {
  // Ordinary planned/pending requests only. Never relabel already approved
  // leave, and don't infer Ghana observed dates from nominal calendar labels.
  if (!closures || request.isEmergency || (request.status !== "planned" && request.status !== "pending")) return [];
  const closedDates = new Set(closures.map(({ holidayDate }) => holidayDate));
  return [...new Set(request.dates.filter((date) => closedDates.has(date)))].sort();
}
