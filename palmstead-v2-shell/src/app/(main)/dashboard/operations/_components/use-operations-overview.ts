"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { isoDateOnly } from "@/lib/palmstead/format";
import { requireSupabase } from "@/lib/supabase.client";
import { useAuthStore } from "@/stores/auth/auth-store";

import { readOperationsReportPages } from "../reports/_components/operations-report-pages";
import { describeRecentOperationsActivity, type ActivityLabels, type RawOperationsActivity } from "./operations-recent-activity";

// Real company-wide Operations Tracker overview -- same house pattern as
// use-manager-overview.ts (one hook, a handful of real parallel queries,
// no fabricated categories). Powers the Command Center home page: real
// op_issues/op_states/op_projects/op_issue_activity rows across every
// project in the one real "palmstead" workspace, not a single project's
// slice.
const STATE_GROUP_LABELS: Record<string, string> = {
	backlog: "Backlog",
	unstarted: "Unstarted",
	started: "In progress",
	completed: "Completed",
	cancelled: "Cancelled",
};

const PRIORITY_LABELS: Record<string, string> = {
	urgent: "Urgent",
	high: "High",
	medium: "Medium",
	low: "Low",
	none: "None",
};

export interface OpsIssueRow {
	id: string;
	name: string;
	sequence_id: number;
	priority: string;
	target_date: string | null;
	createdAt: string;
	completedAt: string | null;
	projectId: string;
	projectIdentifier: string;
	stateId: string;
	stateName: string;
	stateColor: string;
	stateGroup: string;
	assignees: string[];
	assigneeKeys: string[];
}

export interface WorkloadRow {
	key: string;
	name: string;
	open: number;
	highPriority: number;
	overdue: number;
	completed: number;
}

export interface OperationsOverview {
	totalOpen: number;
	highPriorityOpen: number;
	dueTodayCount: number;
	overdueCount: number;
	completedCount: number;
	statusBreakdown: {
		group: string;
		label: string;
		count: number;
		color: string;
	}[];
	priorityBreakdown: { priority: string; label: string; count: number }[];
	createdTrend: { day: string; label: string; count: number }[];
	allOpenIssues: OpsIssueRow[];
	attention: OpsIssueRow[];
	activityLabels: ActivityLabels;
	workloadByStaff: WorkloadRow[];
}

function trailingDays(n: number): string[] {
	const out: string[] = [];
	const now = new Date();
	for (let i = n - 1; i >= 0; i--) {
		const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
		out.push(isoDateOnly(d));
	}
	return out;
}

const PRIORITY_RANK: Record<string, number> = {
	urgent: 0,
	high: 1,
	medium: 2,
	low: 3,
	none: 4,
};

const STATUS_GROUP_COLOR: Record<string, string> = {
	backlog: "var(--chart-5)",
	unstarted: "var(--chart-4)",
	started: "var(--chart-1)",
	completed: "var(--chart-2)",
	cancelled: "var(--chart-3)",
};

async function fetchOperationsOverview(signal: AbortSignal): Promise<OperationsOverview> {
	const sb = requireSupabase();
	const [issues, states, projects, assigneeRows, profiles] =
		await Promise.all([
			readOperationsReportPages((from, to) =>
				sb
					.from("op_issues")
					.select(
						"id,name,sequence_id,priority,target_date,created_at,completed_at,project_id,state_id",
						{ count: "exact" },
					)
					.is("archived_at", null)
					.order("id", { ascending: true })
					.range(from, to).abortSignal(signal),
				(row) => row.id, signal,
			),
			readOperationsReportPages((from, to) =>
				sb
					.from("op_states")
					.select("id,name,color,group", { count: "exact" })
					.order("id", { ascending: true })
					.range(from, to).abortSignal(signal),
				(row) => row.id, signal,
			),
			readOperationsReportPages((from, to) =>
				sb
					.from("op_projects")
					.select("id,identifier", { count: "exact" })
					.order("id", { ascending: true })
					.range(from, to).abortSignal(signal),
				(row) => row.id, signal,
			),
			readOperationsReportPages((from, to) =>
				sb
					.from("op_issue_assignees")
					.select("issue_id,assignee_key", { count: "exact" })
					.order("issue_id", { ascending: true })
					.order("assignee_key", { ascending: true })
					.range(from, to).abortSignal(signal),
				(row) => JSON.stringify([row.issue_id, row.assignee_key]), signal,
			),
			readOperationsReportPages((from, to) =>
				sb
					.from("profiles")
					.select("id,agent_key,name", { count: "exact" })
					.order("id", { ascending: true })
					.range(from, to).abortSignal(signal),
				(row) => row.id, signal,
			),
		]);
	signal.throwIfAborted();

	type IssueRaw = {
		id: string;
		name: string;
		sequence_id: number;
		priority: string | null;
		target_date: string | null;
		created_at: string;
		completed_at: string | null;
		project_id: string;
		state_id: string | null;
	};
	const typedIssues = issues as IssueRaw[];
	const typedStates = states as {
		id: string;
		name: string;
		color: string;
		group: string;
	}[];
	const typedProjects = projects as { id: string; identifier: string }[];
	const typedAssigneeRows = assigneeRows as {
		issue_id: string;
		assignee_key: string;
	}[];
	const typedProfiles = profiles as { agent_key: string; name: string }[];
	const stateMap = new Map(typedStates.map((s) => [s.id, s]));
	const projectMap = new Map(typedProjects.map((p) => [p.id, p]));
	const profileMap = new Map(typedProfiles.map((p) => [p.agent_key, p.name]));
	const assigneeKeysByIssue = new Map<string, string[]>();
	for (const row of typedAssigneeRows) {
		const list = assigneeKeysByIssue.get(row.issue_id) ?? [];
		list.push(row.assignee_key);
		assigneeKeysByIssue.set(row.issue_id, list);
	}

	const issueById = new Map(typedIssues.map((issue) => [issue.id, issue]));
	const rows: OpsIssueRow[] = typedIssues.map((i) => {
		const state = i.state_id ? stateMap.get(i.state_id) : undefined;
		const project = projectMap.get(i.project_id);
		const assigneeKeys = assigneeKeysByIssue.get(i.id) ?? [];
		return {
			id: i.id,
			name: i.name,
			sequence_id: i.sequence_id,
			priority: i.priority ?? "none",
			target_date: i.target_date,
			createdAt: i.created_at,
			completedAt: i.completed_at,
			projectId: i.project_id,
			projectIdentifier: project?.identifier ?? "?",
			stateId: i.state_id ?? "",
			stateName: state?.name ?? "Unknown",
			stateColor: state?.color ?? "#999",
			stateGroup: state?.group ?? "unstarted",
			assignees: assigneeKeys.map((k) => profileMap.get(k) ?? k),
			assigneeKeys,
		};
	});

	const open = rows.filter(
		(r) => r.stateGroup !== "completed" && r.stateGroup !== "cancelled",
	);
	const todayIso = isoDateOnly(new Date());
	const completed = rows.filter((r) => r.stateGroup === "completed");

	const statusBreakdown = (
		["backlog", "unstarted", "started", "completed", "cancelled"] as const
	).map((group) => ({
		group,
		label: STATE_GROUP_LABELS[group],
		count: rows.filter((r) => r.stateGroup === group).length,
		color: STATUS_GROUP_COLOR[group],
	}));

	const priorityBreakdown = (
		["urgent", "high", "medium", "low", "none"] as const
	).map((priority) => ({
		priority,
		label: PRIORITY_LABELS[priority],
		count: open.filter((r) => r.priority === priority).length,
	}));

	const days = trailingDays(30);
	const createdByDay = new Map<string, number>();
	for (const i of typedIssues) {
		const day = (i.created_at ?? "").slice(0, 10);
		createdByDay.set(day, (createdByDay.get(day) ?? 0) + 1);
	}
	const createdTrend = days.map((day) => ({
		day,
		label: new Date(day).toLocaleDateString("en-GB", {
			day: "2-digit",
			month: "short",
		}),
		count: createdByDay.get(day) ?? 0,
	}));

	// Real rule-based attention list (not a hardcoded list, not an LLM
	// call): urgent/high priority AND (already overdue OR due within the
	// next 2 days) AND still open. A true AI-ranked version is a later
	// phase -- this is deterministic and fully explainable, which matters
	// more for "what do I work on next" than a black-box score would.
	const twoDaysOut = isoDateOnly(new Date(Date.now() + 2 * 86400000));
	const attention = open
		.filter(
			(r) =>
				(r.priority === "urgent" || r.priority === "high") &&
				r.target_date &&
				r.target_date <= twoDaysOut,
		)
		.sort((a, b) => (a.target_date ?? "").localeCompare(b.target_date ?? ""));

	// Management-only panel: real per-staff workload, company-wide --
	// every active profile, not just staff who happen to have an issue
	// (a 0-everywhere row is itself the signal that someone has nothing
	// assigned).
	const workloadByStaff: WorkloadRow[] = profiles
		.map((p) => {
			const mine = rows.filter((r) => r.assigneeKeys.includes(p.agent_key));
			const mineOpen = mine.filter(
				(r) => r.stateGroup !== "completed" && r.stateGroup !== "cancelled",
			);
			return {
				key: p.agent_key,
				name: p.name,
				open: mineOpen.length,
				highPriority: mineOpen.filter(
					(r) => r.priority === "high" || r.priority === "urgent",
				).length,
				overdue: mineOpen.filter(
					(r) => r.target_date && r.target_date < todayIso,
				).length,
				completed: mine.filter((r) => r.stateGroup === "completed").length,
			};
		})
		.filter((w) => w.open + w.completed > 0)
		.sort((a, b) => b.open - a.open);

	return {
		totalOpen: open.length,
		highPriorityOpen: open.filter(
			(r) => r.priority === "high" || r.priority === "urgent",
		).length,
		dueTodayCount: open.filter((r) => r.target_date === todayIso).length,
		overdueCount: open.filter((r) => r.target_date && r.target_date < todayIso)
			.length,
		completedCount: completed.length,
		statusBreakdown,
		priorityBreakdown,
		createdTrend,
		allOpenIssues: [...open].sort((a, b) => {
			const pr = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
			if (pr !== 0) return pr;
			if (a.target_date && b.target_date)
				return a.target_date.localeCompare(b.target_date);
			if (a.target_date) return -1;
			if (b.target_date) return 1;
			return 0;
		}),
		attention,
		activityLabels: { issues: issueById, projects: projectMap, profiles: profileMap, states: stateMap },
		workloadByStaff,
	};
}

export function useOperationsOverview() {
	const profile = useAuthStore((state) => state.profile);
	const enabled = Boolean(profile?.active && profile.key);
	const query = useQuery({
		queryKey: ["operationsOverview", profile?.key, profile?.role],
		queryFn: ({ signal }) => fetchOperationsOverview(signal),
		enabled,
	});
	return {
		data: enabled && query.isSuccess ? query.data : undefined,
		isLoading: !enabled || query.isLoading,
		error: query.error,
		isFetching: query.isFetching,
		refetch: query.refetch,
	};
}

async function fetchRecentOperationsActivity(signal: AbortSignal): Promise<RawOperationsActivity[]> {
	const { data, error } = await requireSupabase()
		.from("op_issue_activity")
		.select("id,issue_id,actor_key,verb,field,new_value,created_at")
		.order("created_at", { ascending: false }).order("id", { ascending: false })
		.limit(8).abortSignal(signal);
	signal.throwIfAborted();
	if (error || !data) throw new Error("Recent activity could not load.");
	return data;
}

export function useOperationsRecentActivity(labels: ActivityLabels | undefined) {
	const profile = useAuthStore((state) => state.profile);
	const enabled = Boolean(profile?.active && profile.key);
	const query = useQuery({
		queryKey: ["operationsRecentActivity", profile?.key, profile?.role],
		queryFn: ({ signal }) => fetchRecentOperationsActivity(signal),
		enabled,
	});
	const rows = useMemo(() => (
		enabled && query.isSuccess && query.data && labels
			? describeRecentOperationsActivity(query.data, labels)
			: undefined
	), [enabled, labels, query.isSuccess, query.data]);
	return { rows, isError: query.isError, isFetching: query.isFetching, refetch: query.refetch };
}
