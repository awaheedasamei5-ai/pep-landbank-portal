import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readOperationsReportPages } from "../src/app/(main)/dashboard/operations/reports/_components/operations-report-pages.ts";

test("overview issue and multi-assignee pages retain older rows under provider caps", async () => {
  const issues = Array.from({ length: 1001 }, (_, i) => ({ id: String(i) }));
  const assignments = issues.flatMap(({ id }, i) => i < 2 ? [{ issue: id, person: "A" }, { issue: id, person: "B" }] : [{ issue: id, person: "A" }]);
  const signal = new AbortController().signal;
  const source = (rows) => async (from, to) => ({ data: rows.slice(from, Math.min(to + 1, from + 400)), count: rows.length, error: null });
  const [allIssues, allAssignments] = await Promise.all([
    readOperationsReportPages(source(issues), (row) => row.id, signal),
    readOperationsReportPages(source(assignments), (row) => JSON.stringify([row.issue, row.person]), signal),
  ]);
  assert.deepEqual(allIssues, issues);
  assert.deepEqual(allAssignments, assignments);
});

test("the live overview reader counts all five required sources, keeps the recent feed bounded, and scopes cache to the active viewer", () => {
  const src = readFileSync(new URL("../src/app/(main)/dashboard/operations/_components/use-operations-overview.ts", import.meta.url), "utf8");
  assert.equal([...src.matchAll(/count: "exact"/g)].length, 5);
  assert.match(src, /order\("assignee_key"/);
  assert.match(src, /JSON\.stringify\(\[row\.issue_id, row\.assignee_key\]\)/);
  assert.match(src, /\.limit\(8\)\.abortSignal\(signal\)/);
  assert.match(src, /queryKey: \["operationsOverview", profile\?\.key, profile\?\.role\]/);
  assert.match(src, /enabled && query\.isSuccess \? query\.data : undefined/);
});

test("a failed refresh leaves Retry and no misleading dashboard zeros", () => {
  const src = readFileSync(new URL("../src/app/(main)/dashboard/operations/_components/operations-command-center.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(error\) \{[\s\S]*?void refetch\(\)[\s\S]*?Try again/);
  assert.doesNotMatch(src, /Showing the last loaded dashboard data/);
});

test("recent activity has its own role-scoped query, error and Retry", () => {
  const reader = readFileSync(new URL("../src/app/(main)/dashboard/operations/_components/use-operations-overview.ts", import.meta.url), "utf8");
  const start = reader.indexOf("async function fetchRecentOperationsActivity");
  assert.ok(start > 0);
  assert.doesNotMatch(reader.slice(0, start), /\.from\("op_issue_activity"\)/);
  assert.match(reader.slice(start), /queryKey: \["operationsRecentActivity", profile\?\.key, profile\?\.role\]/);
  const view = readFileSync(new URL("../src/app/(main)/dashboard/operations/_components/operations-command-center.tsx", import.meta.url), "utf8");
  assert.match(view, /activity\.isError[\s\S]*void activity\.refetch\(\)[\s\S]*Retry activity/);
  assert.match(view, /return a\.projectId \? \(/);
});

test("activity translates visible labels without suggesting an unavailable issue link", async () => {
  const { describeRecentOperationsActivity } = await import("../src/app/(main)/dashboard/operations/_components/operations-recent-activity.ts");
  const sample = { id: "event", issue_id: "task", actor_key: "staff-a", verb: "updated", field: "state", new_value: "done", created_at: "2026-12-08T10:00:00Z" };
  const scope = {
    issues: new Map([["task", { name: "Example work item", project_id: "proj", sequence_id: 12 }]]),
    profiles: new Map([["staff-a", "Example person"]]),
    projects: new Map([["proj", { identifier: "OPS" }]]),
    states: new Map([["done", { name: "Completed" }]]),
  };
  const [visible, unavailable] = describeRecentOperationsActivity([sample, { ...sample, issue_id: "archived", new_value: "missing-state" }], scope);
  assert.deepEqual([visible.newValue, visible.actorName, visible.projectIdentifier, visible.issueSequence], ["Completed", "Example person", "OPS", 12]);
  assert.equal(unavailable.projectId, null);
  assert.equal(unavailable.issueSequence, null);
  assert.equal(unavailable.newValue, "an unavailable status");
});
