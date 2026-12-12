export const staffSatisfactionEnabled = process.env.NEXT_PUBLIC_SVE_STAFF_METER !== "false";
export const categories = { needs_attention: "Needs attention", mixed: "Mixed", positive: "Positive" } as const;
export const bands = { "12_19": "12–19", "20_29": "20–29", "30_49": "30–49", "50_plus": "50+" } as const;
export type Summary = { status: "withheld" } |
  { status: "published"; category: keyof typeof categories; responseBand: keyof typeof bands };
export type Meter = { status: "off" } | { status: "setup" } | { month: string; status: "collecting" } | (Summary & { month: string });
export type ManagementMeter = { status: "off" } | { status: "collecting"; month: string } |
  { status: "ready"; month: string | null; monthClosed: boolean; publicationEnabled: boolean; staff: ({ staffKey: string; name: string } & Summary)[] };

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Could not verify the satisfaction report.");
  return value as Record<string, unknown>;
}
function monthOf(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-01$/.test(value)) throw new Error("Invalid month.");
  return value;
}
function summary(row: Record<string, unknown>): Summary {
  if (row.status === "withheld") return { status: "withheld" };
  if (row.status === "published" && typeof row.category === "string" && Object.hasOwn(categories, row.category) &&
      typeof row.responseBand === "string" && Object.hasOwn(bands, row.responseBand)) {
    return { status: "published", category: row.category as keyof typeof categories,
      responseBand: row.responseBand as keyof typeof bands };
  }
  throw new Error("Could not verify the satisfaction report.");
}
export function parseMeter(value: unknown): Meter {
  const row = object(value);
  if (row.status === "off") return { status: "off" };
  if (row.status === "setup") return { status: "setup" };
  const month = monthOf(row.month);
  if (row.status === "collecting") return { status: "collecting", month };
  return { ...summary(row), month };
}
export function parseManagementMeter(value: unknown): ManagementMeter {
  const row = object(value);
  if (row.status === "off") return { status: "off" };
  if (row.status === "collecting") return { status: "collecting", month: monthOf(row.month) };
  if (row.status !== "ready" || typeof row.publicationEnabled !== "boolean" || !Array.isArray(row.staff)) throw new Error("Could not verify Staff feedback.");
  const month = row.month === null && !row.publicationEnabled ? null : monthOf(row.month);
  // The deployed setup-only RPC has no monthClosed field. That is
  // missing evidence, not proof that the rating period has closed.
  const monthClosed = row.monthClosed === true;
  if (monthClosed && (!row.publicationEnabled || !month)) throw new Error("Could not verify the reporting period.");
  const used = new Set<string>();
  const staff = row.staff.map((value: unknown) => {
    const entry = object(value);
    if (typeof entry.staffKey !== "string" || !entry.staffKey.trim() || used.has(entry.staffKey) ||
        typeof entry.name !== "string" || !entry.name.trim()) throw new Error("Could not verify a Staff entry.");
    used.add(entry.staffKey);
    const result = summary(entry);
    if (result.status === "published" && !monthClosed) throw new Error("Could not verify a closed period.");
    return { staffKey: entry.staffKey, name: entry.name, ...result };
  });
  return { status: "ready", month, monthClosed, publicationEnabled: row.publicationEnabled, staff };
}
export const displayMonth = (date: string) => new Intl.DateTimeFormat("en-GH", {
  month: "long", year: "numeric", timeZone: "Africa/Accra",
}).format(new Date(date + "T00:00:00Z"));
