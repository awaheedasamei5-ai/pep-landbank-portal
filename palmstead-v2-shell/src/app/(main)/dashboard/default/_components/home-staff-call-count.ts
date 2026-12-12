import type { SupabaseClient } from "@supabase/supabase-js";
import { isCallActivity } from "../../../../../webnext/shared/lib/callTiming.ts";

type Scope = { staffKey: string; day: string };
const MAX_DAY_ACTIVITY = 500;
const LEAD_BATCH_SIZE = 75;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const invalidCount = () => new Error("Today’s call log count could not be verified.");

export function homeStaffCallCountKey({ staffKey, day }: Scope) {
  // Call Log saves and the existing dashboard realtime bridge invalidate this prefix.
  return ["scopedActivityAll", "home-personal-call-count", staffKey, day] as const;
}

export async function readHomeStaffCallCount(client: SupabaseClient, { staffKey, day }: Scope, signal: AbortSignal) {
  // Africa/Accra is UTC year-round. Use the date the entry was saved, not the
  // optional staff-entered time of the conversation.
  const start = new Date(day + "T00:00:00.000Z");
  if (!staffKey || staffKey === "company" || !Number.isFinite(+start) || start.toISOString().slice(0, 10) !== day) {
    throw invalidCount();
  }
  const end = new Date(+start + 86_400_000);
  const entries = await client.from("activity_log")
    .select("id,agent_key,lead_id,action,method,created_at", { count: "exact" })
    .eq("agent_key", staffKey).not("lead_id", "is", null)
    .gte("created_at", start.toISOString()).lt("created_at", end.toISOString())
    .order("id").range(0, MAX_DAY_ACTIVITY - 1).abortSignal(signal);
  if (entries.error || !Array.isArray(entries.data) || entries.data.length !== entries.count ||
      entries.data.length > MAX_DAY_ACTIVITY) throw invalidCount();

  const entryIds = new Set<string>();
  const calls = new Map<string, number>();
  for (const entry of entries.data) {
    const when = typeof entry.created_at === "string" ? Date.parse(entry.created_at) : NaN;
    if (typeof entry.id !== "string" || !uuid.test(entry.id) || entryIds.has(entry.id) ||
        entry.agent_key !== staffKey || typeof entry.lead_id !== "string" || !uuid.test(entry.lead_id) ||
        !Number.isFinite(when) || when < +start || when >= +end ||
        (entry.action != null && typeof entry.action !== "string") ||
        (entry.method != null && typeof entry.method !== "string")) throw invalidCount();
    entryIds.add(entry.id);
    if (isCallActivity(entry)) calls.set(entry.lead_id, (calls.get(entry.lead_id) ?? 0) + 1);
  }

  const ids = Array.from(calls.keys()).sort();
  let count = 0;
  // Match the existing My Pipeline active client scope. Do not use the
  // activity's free-text client name, or download the complete client list.
  for (let i = 0; i < ids.length; i += LEAD_BATCH_SIZE) {
    const batch = new Set(ids.slice(i, i + LEAD_BATCH_SIZE));
    const leads = await client.from("leads").select("id,agent_key,deleted_at", { count: "exact" })
      .eq("agent_key", staffKey).is("deleted_at", null).in("id", Array.from(batch)).abortSignal(signal);
    if (leads.error || !Array.isArray(leads.data) || leads.data.length !== leads.count) throw invalidCount();
    for (const lead of leads.data) {
      if (!batch.delete(lead.id) || lead.agent_key !== staffKey || lead.deleted_at !== null) throw invalidCount();
      count += calls.get(lead.id) ?? 0;
    }
  }
  return count;
}
