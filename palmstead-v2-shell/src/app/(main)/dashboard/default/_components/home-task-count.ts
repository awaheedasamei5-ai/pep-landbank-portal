import type { SupabaseClient } from "@supabase/supabase-js";

type TaskCountScope = { staffKey: string; start: string; until: string };

export function homeOpenTaskCountKey({ staffKey, start, until }: TaskCountScope) {
  // The existing My Schedule mutations invalidate this prefix.
  return ["myTodos", "home-open-count", staffKey, start, until] as const;
}

export async function readHomeOpenTaskCount(
  client: SupabaseClient,
  { staffKey, start, until }: TaskCountScope,
  signal: AbortSignal,
) {
  if (!staffKey) throw new Error("Schedule scope is not available.");
  const { count, error } = await client.from("op_todos")
    .select("id", { head: true, count: "exact" })
    .eq("assigned_to", staffKey)
    .eq("status", "open")
    .gte("item_date", start)
    .lte("item_date", until)
    .abortSignal(signal);
  if (error || typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) {
    throw new Error("The upcoming task count could not be verified.");
  }
  return count;
}
