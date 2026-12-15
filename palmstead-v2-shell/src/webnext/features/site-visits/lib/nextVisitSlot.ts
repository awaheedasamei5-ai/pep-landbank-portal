// Normalize both PostgreSQL clock values and labels written by the booking form.
export function visitSlotClock(time: string | null): string | null {
  const input = time?.trim() ?? '';
  const clock = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(input);
  if (clock) return `${clock[1]}:${clock[2]}`;
  const legacy = /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\s+(1[0-2]|0?[1-9]):([0-5]\d)\s*([ap]m)$/i.exec(input);
  if (!legacy) return null;
  const hour = Number(legacy[1]) % 12 + (legacy[3].toLowerCase() === 'pm' ? 12 : 0);
  return `${String(hour).padStart(2, '0')}:${legacy[2]}`;
}

// Ghana uses UTC year-round. Invalid or untimed bookings remain in the register.
export function nextVisitSlotMs(date: string, time: string | null): number {
  const clock = visitSlotClock(time);
  if (!clock || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const instant = Date.parse(`${date}T${clock}:00Z`);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === date ? instant : NaN;
}
