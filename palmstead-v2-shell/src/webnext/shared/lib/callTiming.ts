export interface StaffReportedCallTiming {
  startedAt: string;
  endedAt: string;
  durationMinutes: number;
}

export const ACCRA_TIME_ZONE = "Africa/Accra";

const dateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: ACCRA_TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const clockTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: ACCRA_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function accraDayKey(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  if (!Number.isFinite(+date)) return "";
  // For all supported call dates, Accra uses GMT year-round.
  return date.toISOString().slice(0, 10);
}

function parseAccraMinute(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time) || date < "2000-01-01") return null;
  const raw = `${date}T${time}:00.000Z`;
  const parsed = new Date(raw);
  // Comparing the canonical form rejects rolled-over invalid dates or 24:00.
  return Number.isFinite(+parsed) && parsed.toISOString() === raw ? raw : null;
}

export function parseStaffReportedCallTiming(
  input: { date: string; start: string; endDate: string; end: string },
  now = new Date(),
): { ok: true; timing: StaffReportedCallTiming } | { ok: false; error: string } {
  const startedAt = parseAccraMinute(input.date, input.start);
  const endedAt = parseAccraMinute(input.endDate || input.date, input.end);
  if (!startedAt || !endedAt) return { ok: false, error: "Enter a valid call date, start time and end time." };
  if (endedAt < startedAt) {
    return { ok: false, error: "The end time can’t be before the start. If it went past midnight, add the end date." };
  }
  if (new Date(endedAt) > now) return { ok: false, error: "The call end can’t be in the future." };
  return {
    ok: true,
    timing: { startedAt, endedAt, durationMinutes: (+new Date(endedAt) - +new Date(startedAt)) / 60_000 },
  };
}

export function isCallActivity(entry: { action: string | null; method: string | null }): boolean {
  const action = entry.action?.trim().toLowerCase();
  const method = entry.method?.trim().toLowerCase();
  return action === "call" || (action === "pipeline update" && (method === "phone" || method === "phone call"));
}

export function formatAccraLoggedAt(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(+date) ? dateTime.format(date) : null;
}

export function formatDurationMinutes(minutes: number): string {
  if (minutes === 0) return "Same minute";
  const hours = Math.floor(minutes / 60);
  const remaining = minutes % 60;
  return hours ? `${hours} hr${remaining ? ` ${remaining} min` : ""}` : `${remaining} min`;
}

export function formatStaffReportedCallTiming(startedAt?: string | null, endedAt?: string | null) {
  if (!startedAt || !endedAt) return null;
  const start = new Date(startedAt);
  const end = new Date(endedAt);
  const duration = (+end - +start) / 60_000;
  if (!Number.isInteger(duration) || duration < 0) return null;
  return {
    date: dateTime.format(start),
    end: accraDayKey(start) === accraDayKey(end) ? clockTime.format(end) : dateTime.format(end),
    duration: formatDurationMinutes(duration),
  };
}
