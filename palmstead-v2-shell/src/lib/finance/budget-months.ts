export const BUDGET_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function amountToCents(value: string): number | null {
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) ? cents : null;
}

export function evenBudgetMonths(annual: string): string[] | null {
  const cents = amountToCents(annual);
  if (cents === null || cents <= 0) return null;
  const base = Math.floor(cents / 12);
  const remainder = cents % 12;
  return BUDGET_MONTHS.map((_, index) => ((base + (index < remainder ? 1 : 0)) / 100).toFixed(2));
}

export function monthlyBudgetTotal(values: readonly string[]): number | null {
  if (values.length !== 12) return null;
  let total = 0;
  for (const value of values) {
    const cents = amountToCents(value);
    if (cents === null) return null;
    total += cents;
  }
  return Number.isSafeInteger(total) ? total : null;
}

