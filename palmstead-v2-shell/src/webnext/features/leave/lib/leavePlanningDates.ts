const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY = 86_400_000;

function utcDay(value: string): number | null {
  if (!ISO_DAY.test(value)) return null;
  const instant = Date.parse(value + "T00:00:00Z");
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value ? instant : null;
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
