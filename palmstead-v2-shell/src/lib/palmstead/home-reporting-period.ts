const accraMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Accra", year: "numeric", month: "2-digit" });
const monthName = new Intl.DateTimeFormat("en-GH", { timeZone: "UTC", month: "long", year: "numeric" });
const shortName = new Intl.DateTimeFormat("en-GH", { timeZone: "UTC", month: "short" });

export function homeAccraMonth(now = new Date()): string {
  const parts = accraMonth.formatToParts(now);
  return `${parts.find((part) => part.type === "year")?.value}-${parts.find((part) => part.type === "month")?.value}`;
}

export function homeCollectionsPeriod(month: string) {
  const [year, index] = month.split("-").map(Number);
  const months = Array.from({ length: 6 }, (_, i) => new Date(Date.UTC(year, index + i - 6, 1)).toISOString().slice(0, 7));
  return {
    months,
    from: `${months[0]}-01`,
    through: new Date(Date.UTC(year, index, 0)).toISOString().slice(0, 10),
  };
}

export function homeMonthLabel(month: string, short = false): string {
  return (short ? shortName : monthName).format(new Date(`${month}-01T00:00:00Z`));
}

// The provider caps a response independently of the requested selection.
// Count and rows are from one statement, so it is safer to withhold figures
// for an oversized result than to show a partial set or stitch cash pages.
export function completeHomeRows<T>(response: { data: unknown; count: number | null; error: unknown }): T[] {
  if (response.error || !Array.isArray(response.data) || response.count !== response.data.length) {
    throw new Error("Home could not verify all rows for this view.");
  }
  return response.data as T[];
}

export function homeCollectionTrend(month: string, rows: readonly { payment_date: string; amount: number | string }[]) {
  const { months, from, through } = homeCollectionsPeriod(month);
  const values = new Map(months.map((m) => [m, 0]));
  for (const row of rows) {
    const key = row.payment_date.slice(0, 7);
    const current = values.get(key);
    const amount = Math.round(Number(row.amount) * 100);
    if (current === undefined || row.payment_date < from || row.payment_date > through
      || row.amount == null || !Number.isSafeInteger(amount) || !Number.isSafeInteger(current + amount)) {
      throw new Error("Home could not verify the payment amount or date.");
    }
    values.set(key, current + amount);
  }
  return months.map((m) => ({ month: m, collected: (values.get(m) ?? 0) / 100 }));
}
