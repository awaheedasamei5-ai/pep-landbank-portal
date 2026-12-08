const display = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Africa/Accra", day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function describeInvitationExpiry(value: string | null | undefined, now: number) {
  // A generated date lacking an explicit time zone is not reliable enough
  // to infer a registration cutoff.
  if (!value || !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)) return { label: "Expiry unavailable" as const };
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime()) || !Number.isFinite(now)) return { label: "Expiry unavailable" as const };
  return {
    label: instant.getTime() <= now ? "Expiry passed" as const : "Expires" as const,
    iso: instant.toISOString(),
    formatted: display.format(instant),
  };
}
