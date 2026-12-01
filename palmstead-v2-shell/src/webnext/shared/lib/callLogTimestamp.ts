const LOG_TIME_ZONE = "Africa/Accra";
const logDate = new Intl.DateTimeFormat("en-GB", {
  timeZone: LOG_TIME_ZONE,
  day: "numeric",
  month: "short",
  year: "numeric",
});
const logTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: LOG_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// Accept explicit timezone instants (including PostgREST's fractional seconds).
// Date-only and timezone-less values cannot be safely explained as a save time.
const zonedTimestamp =
  /^(\d{4})-(\d{2})-(\d{2})[T ](?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

export function formatCallLogTimestamp(value: string | null | undefined): { text: string; dateTime: string } | null {
  const fields = value ? zonedTimestamp.exec(value) : null;
  if (!value || !fields) return null;
  const [, year, month, day] = fields.map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthLengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (month < 1 || month > 12 || day < 1 || day > monthLengths[month - 1]) return null;

  const instant = new Date(value.replace(" ", "T"));
  if (!Number.isFinite(instant.getTime())) return null;

  return { text: `${logDate.format(instant)}, ${logTime.format(instant)}`, dateTime: instant.toISOString() };
}
