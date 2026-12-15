// Visit times are Ghana appointment slots, not pickup times. Untimed
// bookings are still shown in the register but cannot be called "next".
export function nextVisitSlotMs(date: string, time: string | null): number {
  const match = time?.match(/^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/);
  if (!match || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NaN;
  const instant = Date.parse(`${date}T${match[1]}:${match[2]}:00Z`);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === date ? instant : NaN;
}
