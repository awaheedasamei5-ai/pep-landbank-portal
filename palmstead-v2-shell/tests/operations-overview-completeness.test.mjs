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
