import { dutyScheduleCsvCell } from "./dutyScheduleCsv.ts";

export const rosterStates = ["assigned", "confirmed", "manual", "projected", "needs_cover", "needs_review"] as const;
export type RosterState = (typeof rosterStates)[number];
export type RosterPreviewRow = {
  duty_date: string;
  site: string;
  slot_time: string | null;
  manager_name: string | null;
  status: RosterState;
};

export const rosterLabel: Record<RosterState, string> = {
  assigned: "Assigned",
  confirmed: "Confirmed · awaiting assignment",
  manual: "Manually assigned",
  projected: "Projected",
  needs_cover: "Needs cover",
  needs_review: "Needs review",
};

function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const previousRosterOffset = -4;

export function rosterRange(weekOffset: number, now: Date) {
  if (!Number.isInteger(weekOffset) || (weekOffset < 0 && weekOffset !== previousRosterOffset) || weekOffset > 48) throw new Error("Invalid roster window");
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7) + weekOffset * 7);
  const from = day.toISOString().slice(0, 10);
  day.setUTCDate(day.getUTCDate() + 27);
  return { from, through: day.toISOString().slice(0, 10) };
}

export function decodeRosterRows(data: unknown, from: string, through: string): RosterPreviewRow[] {
  if (!Array.isArray(data)) throw new Error("The roster could not be verified.");
  const seen = new Set<string>();
  return data.map((value) => {
    if (value === null || typeof value !== "object") throw new Error("The roster could not be verified.");
    const row = value as Partial<RosterPreviewRow>;
    if (!validDate(row.duty_date) || row.duty_date < from || row.duty_date > through ||
        typeof row.site !== "string" || row.site.trim().length === 0 || row.site.length > 120 ||
        (row.slot_time !== null && (typeof row.slot_time !== "string" ||
          !/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(row.slot_time))) ||
        (row.manager_name !== null && (typeof row.manager_name !== "string" || !row.manager_name.trim())) ||
        !rosterStates.some((status) => status === row.status) ||
        ((row.status === "assigned" || row.status === "manual" || row.status === "projected") && !row.manager_name)) {
      throw new Error("The roster could not be verified.");
    }
    const key = JSON.stringify([row.duty_date, row.site.trim().toLowerCase(), row.slot_time?.slice(0, 5) ?? null, row.status === "manual" ? row.manager_name : null]);
    if (seen.has(key)) throw new Error("The roster contains conflicting outings.");
    seen.add(key);
    return {
      duty_date: row.duty_date, site: row.site, slot_time: row.slot_time,
      manager_name: row.manager_name, status: row.status,
    } as RosterPreviewRow;
  });
}

export function rosterPreviewCsv(rows: readonly RosterPreviewRow[]) {
  return [
    ["Date (Ghana)", "Time (Ghana)", "Site", "Duty manager", "Status"],
    ...rows.map((row) => [row.duty_date, row.slot_time?.slice(0, 5) ?? "", row.site,
      row.manager_name ?? "", rosterLabel[row.status]]),
  ].map((row) => row.map(dutyScheduleCsvCell).join(",")).join("\r\n") + "\r\n";
}

export type RosterForecastRow = {
  week_start: string;
  manager_name: string | null;
  state: "projected" | "needs_cover";
};

export function forecastYearRange(now: Date) {
  const { from } = rosterRange(0, now);
  const end = new Date(`${from}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 363);
  return { from, through: end.toISOString().slice(0, 10) };
}

export function decodeRosterForecast(data: unknown, from: string, through: string): RosterForecastRow[] {
  if (!Array.isArray(data)) throw new Error("The provisional roster could not be verified.");
  const seen = new Set<string>();
  return data.map((value) => {
    if (value === null || typeof value !== "object") throw new Error("The provisional roster could not be verified.");
    const row = value as Partial<RosterForecastRow>;
    if (!validDate(row.week_start) || row.week_start < from || row.week_start > through ||
        new Date(`${row.week_start}T00:00:00Z`).getUTCDay() !== 1 || seen.has(row.week_start) ||
        (row.state !== "projected" && row.state !== "needs_cover") ||
        (row.state === "projected" && (typeof row.manager_name !== "string" || !row.manager_name.trim())) ||
        (row.state === "needs_cover" && row.manager_name !== null)) {
      throw new Error("The provisional roster could not be verified.");
    }
    seen.add(row.week_start);
    return { week_start: row.week_start, manager_name: row.manager_name, state: row.state } as RosterForecastRow;
  }).sort((a,b) => a.week_start.localeCompare(b.week_start));
}

export function forecastWeekEnd(weekStart: string) {
  const date = new Date(`${weekStart}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 6);
  return date.toISOString().slice(0, 10);
}

export function rosterForecastCsv(rows: readonly RosterForecastRow[], generatedAt: Date) {
  return [
    ["Week starts Monday (Ghana)", "Week ends Sunday (Ghana)", "Provisional duty manager", "Status", "Generated at (UTC)"],
    ...rows.map((row) => [row.week_start, forecastWeekEnd(row.week_start), row.manager_name ?? "",
      row.state === "projected" ? "Projected only - no assignment" : "Needs cover - no assignment",
      generatedAt.toISOString()]),
  ].map((row) => row.map(dutyScheduleCsvCell).join(",")).join("\r\n") + "\r\n";
}
