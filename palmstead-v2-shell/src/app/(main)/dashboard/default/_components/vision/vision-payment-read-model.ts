import type { SupabaseClient } from "@supabase/supabase-js";
import { readVisionPaymentRows } from "./vision-payment-pages";
import { sumHomeDateScope, type HomeDateScope } from "./reference-period";

type Viewer = { active: boolean; role: "agent" | "manager"; staffKey: string };

// One actor/role/date-scoped verified read for the mounted Home KPI and
// chart. Cache derived values only, never individual payment rows.
export async function readVisionPaymentSummary(client: SupabaseClient, viewer: Viewer, period: HomeDateScope, signal: AbortSignal) {
  const rows = await readVisionPaymentRows(client, viewer, period, signal);
  const verified = sumHomeDateScope(period, rows);
  let daily: { key: string; amount: number }[] | null = null;
  // Selected-month charts intentionally show one point per day; rolling
  // charts continue to use the original reference-period buckets.
  if (period.from.endsWith("-01") && period.from.slice(0, 7) === period.to.slice(0, 7)) {
    try {
      const byDay = new Map<string, typeof rows>();
      for (const row of rows) {
        const day = byDay.get(row.payment_date) ?? [];
        day.push(row);
        byDay.set(row.payment_date, day);
      }
      daily = Array.from({ length: Number(period.to.slice(8, 10)) }, (_, i) => {
        const key = period.from.slice(0, 8) + String(i + 1).padStart(2, "0");
        return { key, amount: sumHomeDateScope({ from: key, to: key }, byDay.get(key) ?? []).total };
      });
    } catch {
      // Preserve independent selector behavior: a daily subtotal that cannot
      // be verified blocks that chart, not an otherwise valid period total.
      daily = null;
    }
  }
  return { ...verified, daily };
}

type Summary = Awaited<ReturnType<typeof readVisionPaymentSummary>>;
export const selectVisionPaymentTotal = (summary: Summary) => summary.total;
export const selectVisionPaymentTrend = (summary: Summary) => summary.trend;
export function selectVisionPaymentDays(summary: Summary) {
  if (!summary.daily) throw new Error("Monthly sales could not be verified.");
  return summary.daily;
}

export function visionPaymentReadOptions(viewer: Viewer, period: HomeDateScope, getClient: () => SupabaseClient) {
  return {
    // V2's session store always uses the live source; no demo result shares
    // this key. The existing invalidator matches this prefix.
    queryKey: ["vision-home-payments-received", viewer.role, viewer.staffKey, period.from, period.to, "verified-summary-v1", "live", viewer.active] as const,
    enabled: viewer.active && Boolean(viewer.staffKey),
    retry: false as const,
    queryFn: ({ signal }: { signal: AbortSignal }) => readVisionPaymentSummary(getClient(), viewer, period, signal),
  };
}
