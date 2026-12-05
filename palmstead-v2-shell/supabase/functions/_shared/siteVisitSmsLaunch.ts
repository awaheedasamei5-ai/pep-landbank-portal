// A flag alone must never open the historical queue. Accept only an unambiguous
// UTC instant chosen at launch. Ghana currently uses UTC year-round.
export function smsLaunchCutoff(raw: string | undefined, now = new Date()): string | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(raw)) return null;
  const date = new Date(raw);
  if (!Number.isFinite(date.getTime()) || date.getTime() > now.getTime()) return null;
  return date.toISOString().replace(".000Z", "Z") === raw ? raw : null;
}

export function accraToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
