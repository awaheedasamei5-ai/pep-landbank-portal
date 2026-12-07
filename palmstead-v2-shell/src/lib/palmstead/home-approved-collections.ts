import type { SupabaseClient } from "@supabase/supabase-js";
import { completeHomeRows, homeCollectionsPeriod, homeCollectionTrend } from "./home-reporting-period";

type CollectionRow = { payment_date: string; amount: number | string };

// This metric uses the approved payment's recorded attribution, not the
// linked lead's current owner. The signed-in client retains existing RLS.
export async function readHomeApprovedCollections(
  client: SupabaseClient,
  period: string,
  staffKey: string,
  manager: boolean,
  signal: AbortSignal,
) {
  if (!staffKey) throw new Error("The collections viewer is unavailable.");
  function read(from: string, through: string) {
    const query = client.from("payments").select("amount,payment_date", { count: "exact" })
      .eq("status", "approved").gte("payment_date", from).lte("payment_date", through);
    if (!manager) query.eq("agent_key", staffKey);
    return query.abortSignal(signal);
  }

  const { from, through } = homeCollectionsPeriod(period);
  const result = await read(from, through);
  if (!result.error && Array.isArray(result.data) && result.count !== null
      && Number.isSafeInteger(result.count) && result.count > result.data.length) {
    // Old rows can fill the response even if the current month fits. Do not
    // stitch payment pages or show any months from the partial reading.
    const current = await read(`${period}-01`, through);
    const amount = homeCollectionTrend(period, completeHomeRows<CollectionRow>(current)).at(-1)!.collected;
    return { trend: null, current: amount };
  }

  const trend = homeCollectionTrend(period, completeHomeRows<CollectionRow>(result));
  return { trend, current: trend.at(-1)!.collected };
}
