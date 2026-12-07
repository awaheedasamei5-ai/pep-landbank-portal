import type { SupabaseClient } from "@supabase/supabase-js";

const open = "or(status.neq.Resolved,status.is.null)";
const pageSize = 200;

// RLS remains authoritative. Match the register's existing staff scope.
function staffScope(staffKey: string) {
  if (!staffKey) throw new Error("Complaint viewer is unavailable.");
  const key = '"' + staffKey.replace(/[\\"]/g, "\\$&") + '"';
  return `agent_key.eq.${key},owner.eq.${key}`;
}

function openScope(staffKey: string, manager: boolean) {
  if (!staffKey) throw new Error("Complaint viewer is unavailable.");
  return manager ? "status.neq.Resolved,status.is.null" : `and(or(${staffScope(staffKey)}),${open})`;
}

export const homeComplaintKey = (view: "count" | "list", key: string | undefined, manager: boolean) =>
  ["complaints", "home-open", view, key, manager] as const;

export async function countOpenComplaints(client: SupabaseClient, key: string, manager: boolean, signal: AbortSignal) {
  const { count, error } = await client.from("complaints").select("id", { head: true, count: "exact" })
    .or(openScope(key, manager)).abortSignal(signal);
  if (error) throw error;
  if (count === null) throw new Error("The complaint count could not be verified.");
  return count;
}

type OpenComplaintRow = { id: string; name: string | null; category: string | null; status: string | null; created_at: string | null };

export async function listOpenComplaints(client: SupabaseClient, key: string, manager: boolean, signal: AbortSignal) {
  const rows: OpenComplaintRow[] = [];
  const seen = new Set<string>();
  let total: number | null = null;
  do {
    const { count, data, error } = await client.from("complaints")
      .select("id,name,category,status,created_at", { count: "exact" })
      .or(openScope(key, manager)).order("created_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false }).range(rows.length, rows.length + pageSize - 1)
      .abortSignal(signal).returns<OpenComplaintRow[]>();
    if (error) throw error;
    if (count === null || (total !== null && count !== total) || !data || (!data.length && rows.length !== count)) {
      throw new Error("The open complaint list could not be verified.");
    }
    total = count;
    for (const row of data) {
      if (seen.has(row.id)) throw new Error("Open complaints changed while loading.");
      seen.add(row.id);
      rows.push(row);
    }
    if (rows.length > total) throw new Error("The open complaint list could not be verified.");
  } while (rows.length < total);
  return rows;
}

export async function readComplaintById(client: SupabaseClient, key: string, manager: boolean, id: string, signal: AbortSignal) {
  if (!key) throw new Error("Complaint viewer is unavailable.");
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null;
  const query = client.from("complaints").select("*").eq("id", id);
  if (!manager) {
    query.or(staffScope(key));
  }
  const { data, error } = await query.abortSignal(signal).maybeSingle();
  if (error) throw error;
  return data;
}
