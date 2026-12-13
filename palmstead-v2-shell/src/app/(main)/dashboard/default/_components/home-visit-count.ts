import type { SupabaseClient } from "@supabase/supabase-js";

type VisitCountScope = { agentKey: string; allVisible: boolean; start: string; until: string };

export function homeUpcomingVisitCountKey(scope: VisitCountScope, demoMode: boolean) {
  // Booking, cancellation, rescheduling and the live refresh already invalidate this prefix.
  return ["weekSiteVisits", "home-upcoming-count", scope.agentKey, scope.allVisible, scope.start, scope.until, demoMode] as const;
}

export async function readHomeUpcomingVisitCount(client: SupabaseClient, scope: VisitCountScope, signal: AbortSignal) {
  const { agentKey, allVisible, start, until } = scope;
  if (!agentKey || typeof allVisible !== "boolean") throw new Error("Site visit scope is not available.");
  let query = client.from("site_visits").select("id", { head: true, count: "exact" })
    .is("deleted_at", null)
    // Upcoming excludes both completed attendance and a recorded no-show.
    .is("attended", null)
    .gte("visit_date", start)
    .lte("visit_date", until)
    // Legacy null status was treated as Pending by the register mapper.
    .or("status.is.null,status.not.ilike.cancelled");
  if (!allVisible) query = query.eq("agent_key", agentKey);
  const { count, error } = await query.abortSignal(signal);
  if (error || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
    throw new Error("The upcoming Site Visits count could not be verified.");
  }
  return count;
}

export function homeUpcomingVisitRowsKey(scope: VisitCountScope, demoMode: boolean) {
  return ["weekSiteVisits", "home-upcoming-rows", scope.agentKey, scope.allVisible, scope.start, scope.until, demoMode] as const;
}

export async function readHomeUpcomingVisitRows(client: SupabaseClient, scope: VisitCountScope, signal: AbortSignal) {
  if (!scope.agentKey || typeof scope.allVisible !== "boolean") throw new Error("Site visit scope is not available.");
  let query = client.from("site_visits").select("id,name,site,visit_date,visit_time")
    .is("deleted_at", null).is("attended", null).gte("visit_date", scope.start).lte("visit_date", scope.until)
    .or("status.is.null,status.not.ilike.cancelled");
  if (!scope.allVisible) query = query.eq("agent_key", scope.agentKey);
  const { data, error } = await query.order("visit_date").order("visit_time").order("id").limit(7).abortSignal(signal);
  if (error || !Array.isArray(data) || data.length > 7) throw new Error("Upcoming bookings could not be verified.");
  return data.map((row) => ({ id: String(row.id), name: String(row.name ?? "Client not named"),
    site: String(row.site ?? ""), date: String(row.visit_date), time: typeof row.visit_time === "string" ? row.visit_time.slice(0,5) : "" }));
}
