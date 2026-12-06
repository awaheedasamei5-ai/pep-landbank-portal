export function isWeekendDutyDate(iso: string): boolean {
  return [0, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());
}

// The server supplies only available credits with current eligible evidence.
// Multiple report versions for the same duty do not create another date.
export function eligibleCompLeaveBalance(options: readonly {duty_date: string}[]) {
  const dates = new Set(options.map(option => option.duty_date));
  const weekends = [...dates].filter(isWeekendDutyDate).length;
  return { dates: dates.size, weekends, days: Math.min(weekends, Math.floor(dates.size / 2)) };
}
