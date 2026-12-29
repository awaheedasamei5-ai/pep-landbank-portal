import { homeAccraMonth } from "@/lib/palmstead/home-reporting-period";
import type { DateRange } from "./use-finance-reports";

function startOfMonth(mk: string): string {
  return `${mk}-01`;
}

function endOfMonth(mk: string): string {
  const d = new Date(`${mk}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
}

export function presetRange(preset: string, now = new Date()): DateRange {
  const thisMonth = homeAccraMonth(now);
  const [y, m] = thisMonth.split("-").map(Number);
  if (preset === "this-month") return { start: startOfMonth(thisMonth), end: endOfMonth(thisMonth) };
  if (preset === "last-month") {
    const lm = new Date(Date.UTC(y, m - 2, 1));
    const lmKey = `${lm.getUTCFullYear()}-${String(lm.getUTCMonth() + 1).padStart(2, "0")}`;
    return { start: startOfMonth(lmKey), end: endOfMonth(lmKey) };
  }
  if (preset === "this-quarter") {
    const qStartMonth = Math.floor((m - 1) / 3) * 3 + 1;
    const qStart = `${y}-${String(qStartMonth).padStart(2, "0")}`;
    const qEndDate = new Date(Date.UTC(y, qStartMonth + 2, 0));
    return { start: startOfMonth(qStart), end: qEndDate.toISOString().slice(0, 10) };
  }
  if (preset === "this-year") return { start: `${y}-01-01`, end: `${y}-12-31` };
  return { start: startOfMonth(thisMonth), end: endOfMonth(thisMonth) };
}

export function validReportRange(range: DateRange): boolean {
  function validDay(day: string) {
    if (!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) || day.startsWith("0000")) return false;
    const date = new Date(`${day}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
  }
  return validDay(range.start) && validDay(range.end) && range.start <= range.end;
}

// Display scope follows the existing query bounds; never adjusts the read
// filters or prorates commission/payroll.
export function reportPeriodScope(range: DateRange) {
  const monthRange = {
    start: startOfMonth(range.start.slice(0, 7)),
    end: endOfMonth(range.end.slice(0, 7)),
  };
  const dayLabel = range.start === range.end ? range.start : `${range.start} to ${range.end}`;
  const firstMonth = range.start.slice(0, 7);
  const lastMonth = range.end.slice(0, 7);
  const monthLabel = firstMonth === lastMonth ? firstMonth : `${firstMonth} to ${lastMonth}`;
  const mixed = range.start !== monthRange.start || range.end !== monthRange.end;
  return { monthRange, dayLabel, monthLabel, mixed };
}
