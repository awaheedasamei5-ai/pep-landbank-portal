"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

const PAGE_SIZE = 25;
const READ_SIZE = 500;

type CountedPage<T> = { data: T[] | null; count: number | null; error: { message: string } | null };

export async function readAuditPages<T>(
  read: (from: number, to: number) => PromiseLike<CountedPage<T>>,
  key: (row: T) => string,
  signal: AbortSignal,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  let expected: number | undefined;
  for (;;) {
    signal.throwIfAborted();
    const { data, count, error } = await read(rows.length, rows.length + READ_SIZE - 1);
    if (error) throw error;
    signal.throwIfAborted();
    if (count === null || !data || (expected !== undefined && expected !== count)) {
      throw new Error("The Audit Log changed or could not be verified. Try again.");
    }
    expected = count;
    for (const row of data) {
      const id = key(row);
      if (seen.has(id)) throw new Error("The Audit Log changed while loading. Try again.");
      seen.add(id);
      rows.push(row);
    }
    if (rows.length === expected) return rows;
    if (!data.length || rows.length > expected) {
      throw new Error("The Audit Log read was incomplete. Try again.");
    }
  }
}

export interface AuditLogRow {
  id: string;
  verb: string;
  field: string | null;
  oldValue: string | null;
  newValue: string | null;
  comment: string | null;
  createdAt: string;
  actorKey: string;
  actorName: string;
  issueId: string;
  issueName: string;
  issueSequence: number;
  projectId: string;
  projectIdentifier: string;
  projectName: string;
}

export interface AuditLogFilters {
  projectId: string | "all";
  actorKey: string | "all";
  search: string;
  page: number;
}

export interface AuditLogResult {
  rows: AuditLogRow[];
  total: number;
  pageSize: number;
  page: number;
  projects: { id: string; name: string; identifier: string }[];
  actors: { key: string; name: string }[];
}

type AuditSnapshot = Pick<AuditLogResult, "rows" | "projects" | "actors">;

async function fetchAuditLog(actorKey: string, signal: AbortSignal): Promise<AuditSnapshot> {
  const sb = requireSupabase();
  const [projects, profiles, issues, activity] = await Promise.all([
    readAuditPages((from, to) => sb.from("op_projects").select("id,name,identifier", { count: "exact" })
      .order("id").range(from, to).abortSignal(signal), row => row.id, signal),
    readAuditPages((from, to) => sb.from("profiles").select("id,agent_key,name", { count: "exact" })
      .order("id").range(from, to).abortSignal(signal), row => row.id, signal),
    readAuditPages((from, to) => sb.from("op_issues").select("id,name,sequence_id,project_id", { count: "exact" })
      .order("id").range(from, to).abortSignal(signal), row => row.id, signal),
    readAuditPages((from, to) => {
      const query = sb.from("op_issue_activity")
        .select("id,issue_id,actor_key,verb,field,old_value,new_value,comment,created_at", { count: "exact" })
        .order("created_at", { ascending: false }).order("id", { ascending: false })
        .range(from, to).abortSignal(signal);
      return actorKey === "all" ? query : query.eq("actor_key", actorKey);
    }, row => row.id, signal),
  ]);
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const profileMap = new Map(profiles.map((p) => [p.agent_key, p.name]));
  const issueMap = new Map(issues.map((i) => [i.id, i]));

  const stateIds = new Set<string>();
  for (const r of activity) {
    if (r.field === "state" && r.new_value) stateIds.add(r.new_value);
    if (r.field === "state" && r.old_value) stateIds.add(r.old_value);
  }
  const ids = [...stateIds];
  const stateNameMap = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const batch = ids.slice(i, i + 100);
    const states = await readAuditPages((from, to) =>
      sb.from("op_states").select("id,name", { count: "exact" }).in("id", batch)
        .order("id").range(from, to).abortSignal(signal), row => row.id, signal);
    for (const state of states) stateNameMap.set(state.id, state.name);
  }

  const rows: AuditLogRow[] = activity.map((r) => {
    const issue = issueMap.get(r.issue_id);
    const project = issue ? projectMap.get(issue.project_id) : undefined;
    const resolve = (v: string | null) => (r.field === "state" && v ? (stateNameMap.get(v) ?? v) : v);
    return {
      id: r.id,
      verb: r.verb,
      field: r.field,
      oldValue: resolve(r.old_value),
      newValue: resolve(r.new_value),
      comment: r.comment,
      createdAt: r.created_at,
      actorKey: r.actor_key,
      actorName: profileMap.get(r.actor_key) ?? r.actor_key,
      issueId: r.issue_id,
      issueName: issue?.name ?? "Unknown issue",
      issueSequence: issue?.sequence_id ?? 0,
      projectId: issue?.project_id ?? "",
      projectIdentifier: project?.identifier ?? "?",
      projectName: project?.name ?? "Unknown project",
    };
  });

  return {
    rows,
    projects,
    actors: profiles.flatMap((p) => p.agent_key ? [{ key: p.agent_key, name: p.name }] : []),
  };
}

export function paginateAuditLog(snapshot: AuditSnapshot, filters: Pick<AuditLogFilters, "projectId" | "search" | "page">): AuditLogResult {
  const needle = filters.search.trim().toLowerCase();
  const rows = snapshot.rows.filter((row) => (
    (filters.projectId === "all" || row.projectId === filters.projectId) &&
    (!needle || `${row.actorName} ${row.issueName} ${row.projectIdentifier} ${row.field ?? ""} ${row.newValue ?? ""} ${row.comment ?? ""}`
      .toLowerCase().includes(needle))
  ));
  const total = rows.length;
  const page = Math.min(Math.max(0, filters.page), Math.max(0, Math.ceil(total / PAGE_SIZE) - 1));
  return { ...snapshot, rows: rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE), total, pageSize: PAGE_SIZE, page };
}

export function useOperationsAuditLog({ actorKey, projectId, search, page }: AuditLogFilters) {
  const profile = useAuthStore((state) => state.profile);
  const enabled = Boolean(profile?.active && profile.key);
  const query = useQuery({
    queryKey: ["operationsAuditLog", "snapshot", profile?.key, profile?.role, actorKey],
    queryFn: ({ signal }) => fetchAuditLog(actorKey, signal),
    enabled,
  });
  const data = useMemo(() => (
    enabled && query.isSuccess && query.data ? paginateAuditLog(query.data, { projectId, search, page }) : undefined
  ), [enabled, query.isSuccess, query.data, projectId, search, page]);
  return { data, isLoading: query.isLoading, isError: query.isError, isFetching: query.isFetching, refetch: query.refetch };
}
