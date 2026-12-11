"use client";

import { useQuery } from "@tanstack/react-query";

import { useNavigationAccess } from "@/lib/permissions/use-navigation-access";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

import { readWorkQueue } from "./work-queue-data";

function fetchWorkQueue(signal: AbortSignal) {
  const sb = requireSupabase();

  // Each reader uses the browser's existing signed session and database policies.
  // The Queue does not depend on Overview's activity or historical aggregates.
  return readWorkQueue({
    issues: (from, to) =>
      sb.from("op_issues")
        .select("id,name,sequence_id,priority,target_date,project_id,state_id")
        .is("archived_at", null)
        .order("id")
        .range(from, to)
        .abortSignal(signal),
    states: (from, to) =>
      sb.from("op_states").select("id,name,color,group").order("id").range(from, to).abortSignal(signal),
    projects: (from, to) =>
      sb.from("op_projects").select("id,identifier").order("id").range(from, to).abortSignal(signal),
    assignments: (issueIds, from, to) =>
      sb.from("op_issue_assignees")
        .select("issue_id,assignee_key")
        .in("issue_id", issueIds)
        .order("issue_id")
        .order("assignee_key")
        .range(from, to)
        .abortSignal(signal),
    profiles: (assigneeKeys, from, to) =>
      sb.from("profiles")
        .select("agent_key,name")
        .in("agent_key", assigneeKeys)
        .order("agent_key")
        .range(from, to)
        .abortSignal(signal),
  }, signal);
}

export function useOperationsWorkQueue() {
  const profile = useAuthStore((state) => state.profile);
  const isManager = profile?.role === "manager";
  const access = useNavigationAccess(profile?.active ? profile.key : undefined, isManager);
  const mode = !profile?.active
    ? "denied"
    : isManager
      ? "allowed"
      : access.isError
        ? "error"
        : !access.data
          ? "checking"
          : access.data["operations.projects.view"] === true
            ? "allowed"
            : "denied";

  const queue = useQuery({
    queryKey: ["operationsWorkQueue", profile?.key, profile?.role],
    enabled: mode === "allowed",
    queryFn: ({ signal }) => fetchWorkQueue(signal),
  });

  return {
    data: mode === "allowed" && !queue.isError ? queue.data : undefined,
    isLoading: mode === "checking" || (mode === "allowed" && queue.isPending && !queue.isError),
    isDenied: mode === "denied",
    isError: mode === "error" || (mode === "allowed" && queue.isError),
    isFetching: mode === "error" ? access.isFetching : queue.isFetching,
    retry: () => {
      if (mode === "error") void access.refetch();
      if (mode === "allowed") void queue.refetch();
    },
  };
}
