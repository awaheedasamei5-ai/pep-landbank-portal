const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

const ghanaCalendar = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra", year: "numeric", month: "2-digit", day: "2-digit" });

export function leavePlanningDay(now = new Date()): string {
  const parts = Object.fromEntries(ghanaCalendar.formatToParts(now).map(({ type, value }) => [type, value]));
  return parts.year + "-" + parts.month + "-" + parts.day;
}

// The route parameters are calendar components, not device-local instants.
// Valid explicit planner choices remain independent of the default month/year.
export function leaveRequestInitialPeriod(yearParam: string | null, monthParam: string | null, day = leavePlanningDay()) {
  const year = yearParam && /^\d{4}$/.test(yearParam) && Number(yearParam) > 0
    ? Number(yearParam) : Number(day.slice(0, 4));
  const month = monthParam && /^\d{1,2}$/.test(monthParam) && Number(monthParam) < 12
    ? Number(monthParam) : Number(day.slice(5, 7)) - 1;
  return { year, month };
}

function utcDay(value: string): number | null {
  if (!ISO_DAY.test(value)) return null;
  const instant = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value ? instant : null;
}

export function shiftLeaveCalendarDay(value: string, days: number): string | null {
  const instant = utcDay(value);
  if (instant === null || !Number.isSafeInteger(days)) return null;
  const shifted = new Date(instant + days * DAY);
  return Number.isFinite(shifted.getTime()) ? shifted.toISOString().slice(0, 10) : null;
}

export function exactLeaveCalendarDays(dates: readonly string[]): string[] {
  return [...new Set(dates.filter((date) => utcDay(date) !== null))].sort();
}

export function scheduledLeaveSubmission(dates: readonly string[], today: string) {
  const first = exactLeaveCalendarDays(dates)[0];
  const start = first && utcDay(first);
  const current = utcDay(today);
  if (typeof start !== "number" || current === null) return null;
  const target = new Date(start - 7 * DAY).toISOString().slice(0, 10);
  const state = start < current ? "expired" : start - 7 * DAY <= current ? "due" : "scheduled";
  return { target, state } as const;
}
