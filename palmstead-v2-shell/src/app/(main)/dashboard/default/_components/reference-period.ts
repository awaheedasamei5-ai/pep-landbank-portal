export type HomeDateScope = { from: string; to: string };
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const daySize = 86400000;

export function homeGhanaDay(now = new Date()) {
  const pieces = new Intl.DateTimeFormat("en-CA", {timeZone:"Africa/Accra", year:"numeric", month:"2-digit", day:"2-digit"}).formatToParts(now);
  return ["year","month","day"].map(type => pieces.find(piece => piece.type === type)?.value).join("-");
}

function parseDay(v: string) {
  if (!isoDate.test(v)) return NaN;
  const ms = Date.parse(v + "T00:00:00Z");
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === v ? ms : NaN;
}

export function resolveHomeDateScope(query: Pick<URLSearchParams, "get">, today: string): HomeDateScope {
  const fallback = { from: today.slice(0, 7) + "-01", to: today };
  const from = query.get("from") ?? "";
  const to = query.get("to") ?? "";
  return validHomeDateScope({ from, to }, today) ? { from, to } : fallback;
}

export function validHomeDateScope({ from, to }: HomeDateScope, today: string) {
  return Number.isFinite(parseDay(from)) && Number.isFinite(parseDay(to)) && from <= to && to <= today;
}

export function monthHomeDateScope(month: string, today: string): HomeDateScope | null {
  const from = `${month}-01`;
  if (!Number.isFinite(parseDay(from)) || from > today) return null;
  const d = new Date(parseDay(from));
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  const end = d.toISOString().slice(0, 10);
  return { from, to: end > today ? today : end };
}

export function homeDateBucket(scope: HomeDateScope, date: string) {
  const days = (parseDay(scope.to) - parseDay(scope.from)) / daySize + 1;
  if (days > 730) return date.slice(0, 4);
  if (days > 62) return date.slice(0, 7);
  if (days <= 14) return date;
  const offset = Math.floor((parseDay(date) - parseDay(scope.from)) / (7 * daySize));
  return new Date(parseDay(scope.from) + offset * 7 * daySize).toISOString().slice(0, 10);
}

export function sumHomeDateScope(scope: HomeDateScope, rows: {payment_date: string; amount: string | number}[]) {
  const periods = new Map<string, number>();
  let total = 0;
  for (const row of rows) {
    const date = row.payment_date;
    const rawAmount = row.amount;
    const digits = typeof rawAmount === "string" ? rawAmount.trim() : rawAmount;
    const validAmount = typeof digits === "number" || (typeof digits === "string" && /^-?\d+(?:\.\d+)?$/.test(digits));
    const amount = validAmount ? Math.round(Number(digits) * 100) : NaN;
    if (typeof date !== "string" || !Number.isFinite(parseDay(date)) || date < scope.from || date > scope.to
        || row.amount == null || !Number.isSafeInteger(amount) || !Number.isSafeInteger(total + amount)) {
      throw new Error("Collections could not be verified for this period.");
    }
    total += amount;
    const k = homeDateBucket(scope, date);
    const subtotal = (periods.get(k) ?? 0) + amount;
    if (!Number.isSafeInteger(subtotal)) throw new Error("Collections could not be verified for this period.");
    periods.set(k, subtotal);
  }
  const days = (parseDay(scope.to) - parseDay(scope.from)) / daySize + 1;
  let ms = parseDay(scope.from);
  while (ms <= parseDay(scope.to)) {
    const date = new Date(ms);
    const k = homeDateBucket(scope, date.toISOString().slice(0, 10));
    if (!periods.has(k)) periods.set(k, 0);
    if (days > 730) { date.setUTCFullYear(date.getUTCFullYear() + 1, 0, 1); ms = +date; }
    else if (days > 62) { date.setUTCMonth(date.getUTCMonth() + 1, 1); ms = +date; }
    else ms += (days > 14 ? 7 : 1) * daySize;
  }
  return { total: total / 100, trend: [...periods].sort(([a], [b]) => a.localeCompare(b))
    .map(([key, amount]) => ({ key, amount: amount / 100 })) };
}
