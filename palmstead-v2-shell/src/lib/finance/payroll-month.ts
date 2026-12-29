/** Ghana uses UTC year/month throughout the year. Never read the device-local month. */
export function ghanaPayrollMonth(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

export function isPayrollMonth(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && value.slice(0, 4) !== "0000";
}
