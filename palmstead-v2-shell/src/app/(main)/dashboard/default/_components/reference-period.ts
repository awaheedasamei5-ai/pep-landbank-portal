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

const toIsoDay = (date: Date) => date.toISOString().slice(0, 10);

export function previousHomeDateScope(scope: HomeDateScope, today: string, preset?: string | null): HomeDateScope | null {
  if (!validHomeDateScope(scope, today)) return null;
  const start = new Date(parseDay(scope.from));
  const end = new Date(parseDay(scope.to));
  const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
  if (preset === "year" && sameYear && scope.from.endsWith("-01-01")
      && (scope.to.endsWith("-12-31") || scope.to === today)) {
    const year = start.getUTCFullYear() - 1;
    if (year < 1) return null;
    const priorStart = new Date(start);
    priorStart.setUTCFullYear(year, 0, 1);
    const priorEnd = new Date(end);
    priorEnd.setUTCFullYear(year, end.getUTCMonth() + 1, 0);
    priorEnd.setUTCDate(Math.min(priorEnd.getUTCDate(), end.getUTCDate()));
    return { from: toIsoDay(priorStart), to: toIsoDay(priorEnd) };
  }
  if (start.getUTCDate() === 1 && start.getUTCMonth() === end.getUTCMonth()
    && start.getUTCFullYear() === end.getUTCFullYear()) {
    const priorStart = new Date(start);
    priorStart.setUTCMonth(priorStart.getUTCMonth() - 1, 1);
    const priorEnd = new Date(start);
    priorEnd.setUTCDate(0);
    const endOfMonth = new Date(start);
    endOfMonth.setUTCMonth(endOfMonth.getUTCMonth() + 1, 0);
    if (end.getUTCDate() !== endOfMonth.getUTCDate()) {
      priorEnd.setUTCDate(Math.min(priorEnd.getUTCDate(), end.getUTCDate()));
    }
    return { from: toIsoDay(priorStart), to: toIsoDay(priorEnd) };
  }
  const count = (Number(end) - Number(start)) / daySize + 1;
  const prior = { from: toIsoDay(new Date(Number(start) - count * daySize)), to: toIsoDay(new Date(Number(start) - daySize)) };
  return validHomeDateScope(prior, today) ? prior : null;
}

export function describeHomeCollectionChange(current: number, previous: number) {
  const now = Math.round(current * 100);
  const then = Math.round(previous * 100);
  const change = now - then;
  if (![now, then, change].every(Number.isSafeInteger)) return null;
  return {
    direction: change > 0 ? "up" : change < 0 ? "down" : "unchanged",
    amount: change / 100,
    // A zero or negative starting total does not make a meaningful percentage.
    percent: then > 0 ? (change / then) * 100 : null,
  } as const;
}
