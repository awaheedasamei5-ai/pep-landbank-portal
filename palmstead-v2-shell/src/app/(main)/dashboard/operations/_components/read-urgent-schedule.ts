import type { SupabaseClient } from "@supabase/supabase-js";
import { readCompleteRows } from "../../../../../webnext/shared/lib/scopedEngagementRead.ts";
import { workspaceDeadline } from "./schedule-time.ts";

export const URGENT_TASK_COLUMNS = "id,assigned_to,title,item_date,start_time,end_time,status";

export interface UrgentTask {
  id: string;
  title: string;
  date: string;
  startTime: string | null;
  endTime: string | null;
  status: "open";
}

type RawUrgent = {
  id: string; assigned_to: string; title: string; item_date: string;
  start_time: string | null; end_time: string | null; status: string;
};

function normalizedTime(value: string | null): string | null {
  if (value === null) return "~"; // NULLS LAST, as in the calendar.
  if (typeof value !== "string") return null;
  const parts = /^(\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,6}))?)?$/.exec(value);
  if (!parts || workspaceDeadline("2026-01-01", parts[1]) === null || Number(parts[2] ?? 0) > 59) return null;
  return parts[1] + ":" + (parts[2] ?? "00") + "." + (parts[3] ?? "").padEnd(6, "0");
}

export async function readUrgentSchedule(
  client: Pick<SupabaseClient, "from">,
  assignee: string,
  from: string,
  to: string,
  signal: AbortSignal,
): Promise<UrgentTask[]> {
  signal.throwIfAborted();
  if (!assignee || from > to || workspaceDeadline(from, null) === null || workspaceDeadline(to, null) === null) {
    throw new Error("The task check scope could not be verified.");
  }
  let previous: string | undefined;
  const rows = await readCompleteRows<RawUrgent>(async (offset, limit) => {
    signal.throwIfAborted();
    const { data, count, error } = await client.from("op_todos")
      .select(URGENT_TASK_COLUMNS, { count: "exact" })
      .eq("assigned_to", assignee).eq("status", "open")
      .gte("item_date", from).lte("item_date", to)
      .order("item_date").order("start_time", { nullsFirst: false }).order("id")
      .range(offset, offset + limit - 1).abortSignal(signal);
    signal.throwIfAborted();
    if (error || !Array.isArray(data)) throw new Error("Could not verify the complete task check. Please retry.");
    return { rows: data as RawUrgent[], total: count };
  }, row => {
    const start = normalizedTime(row.start_time);
    if (typeof row.id !== "string" || typeof row.title !== "string" ||
        row.status !== "open" || row.assigned_to !== assignee ||
        typeof row.item_date !== "string" || row.item_date < from || row.item_date > to ||
        workspaceDeadline(row.item_date, null) === null || start === null ||
        normalizedTime(row.end_time) === null) return false;
    const key = row.item_date + "|" + start + "|" + row.id;
    if (previous !== undefined && key <= previous) return false;
    previous = key;
    return true;
  });
  signal.throwIfAborted();
  return rows.map(row => ({
    id: row.id, title: row.title, date: row.item_date,
    startTime: row.start_time?.slice(0, 5) ?? null,
    endTime: row.end_time?.slice(0, 5) ?? null,
    status: "open",
  }));
}

export type UrgentTaskSelection = { scope: string; task: UrgentTask };

export function urgentTaskScope(viewer: string | undefined, role: string | undefined, assignee: string | undefined, allowed: boolean): string | null {
  return allowed && viewer && role && assignee && (role === "manager" || viewer === assignee)
    ? JSON.stringify([viewer, role, assignee]) : null;
}

export function urgentTaskState(task: UrgentTask, assignee: string, row: {
  id: string; assigned_to: string; item_date: string; start_time: string | null; end_time: string | null; status: string;
} | null): "ready" | "unavailable" | "changed" {
  if (!row || row.id !== task.id || row.assigned_to !== assignee) return "unavailable";
  if (row.status !== "open" || row.item_date !== task.date ||
      normalizedTime(row.start_time) === null || normalizedTime(row.end_time) === null ||
      (row.start_time?.slice(0, 5) ?? null) !== task.startTime ||
      (row.end_time?.slice(0, 5) ?? null) !== task.endTime) return "changed";
  return "ready";
}
