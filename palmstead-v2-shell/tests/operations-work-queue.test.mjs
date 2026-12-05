import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { filterWorkQueue, readWorkQueue } from "../src/app/(main)/dashboard/operations/_components/work-queue-data.ts";

const project = { id: "project-1", identifier: "OPS" };
const states = [
  { id: "open", name: "Assigned", color: "#37a", group: "backlog" },
  { id: "progress", name: "In progress", color: "#07a", group: "started" },
  { id: "complete", name: "Done", color: "#0a7", group: "completed" },
  { id: "cancel", name: "Canceled", color: "#888", group: "cancelled" },
];
const issue = (id, props = {}) => ({
  id,
  name: `Task ${id}`,
  sequence_id: Number(id.replace(/\D/g, "")) || 1,
  priority: "none",
  target_date: null,
  project_id: project.id,
  state_id: "open",
  ...props,
});

function fixture({ issues = [], assignments = [], profiles = [], fail } = {}) {
  const calls = [];
  const reader = (name, rows) => async (from, to) => {
    calls.push([name, from, to]);
    if (fail?.name === name && fail?.page === from) return { data: null, error: { message: "fixture unavailable" } };
    return { data: rows.slice(from, to + 1), error: null };
  };
  return {
    calls,
    readers: {
      issues: reader("issues", issues),
      states: reader("states", states),
      assignments: reader("assignments", assignments),
      projects: reader("projects", [project]),
      profiles: reader("profiles", profiles),
    },
  };
}

test("paginates over 1,001 matching issues and an assignee group split at the composite-key boundary", async () => {
  const issues = Array.from({ length: 1001 }, (_, index) => issue(String(index + 1).padStart(4, "0")));
  const profiles = Array.from({ length: 1001 }, (_, index) => ({
    agent_key: `staff-${String(index + 1).padStart(4, "0")}`,
    name: index === 1000 ? "Page Two Assignee" : `Staff ${index + 1}`,
  }));
  const assignments = [
    ...profiles.slice(0, 999).map((profile) => ({ issue_id: "0001", assignee_key: profile.agent_key })),
    { issue_id: "1001", assignee_key: profiles[999].agent_key },
    { issue_id: "1001", assignee_key: profiles[1000].agent_key },
  ];

  const { calls, readers } = fixture({ issues, assignments, profiles });
  const queue = await readWorkQueue(readers);
  assert.equal(queue.length, 1001);
  assert.equal(new Set(queue.map(({ id }) => id)).size, 1001);
  assert.deepEqual(queue.at(-1).assignees, ["Staff 1000", "Page Two Assignee"]);
  assert.equal(queue[0].assignees.length, 999);
  for (const table of ["issues", "assignments", "profiles"]) {
    assert.deepEqual(calls.filter(([name]) => name === table), [[table, 0, 999], [table, 1000, 1999]]);
  }
  assert.ok(!calls.some(([name]) => name === "activity"));
  assert.deepEqual(
    filterWorkQueue(queue, { query: "page two assignee", project: project.id, status: "backlog", priority: "none" }).map(({ id }) => id),
    ["1001"],
  );
});

test("keeps missing/hidden or null state, excludes only closed and cancelled groups, and preserves stable sort", async () => {
  const { readers } = fixture({
    issues: [
      issue("1", { state_id: "complete", priority: "urgent" }),
      issue("2", { state_id: "cancel", priority: "urgent" }),
      issue("3", { state_id: null, priority: "high" }),
      issue("4", { state_id: "not-visible", priority: "urgent", target_date: "2026-12-31" }),
      issue("5", { state_id: "progress", priority: "urgent", target_date: "2026-12-30" }),
      issue("6", { priority: "urgent", target_date: "2026-12-30", project_id: "hidden" }),
      issue("7", { priority: "urgent", target_date: null }),
    ],
    assignments: [{ issue_id: "6", assignee_key: "missing-profile" }],
  });
  const queue = await readWorkQueue(readers);
  assert.deepEqual(queue.map(({ id }) => id), ["5", "6", "4", "7", "3"]);
  assert.equal(queue[0].stateName, "In progress");
  assert.equal(queue[0].stateColor, "#07a");
  assert.equal(queue[1].projectIdentifier, "?");
  assert.deepEqual(queue[1].assignees, ["missing-profile"]);
  assert.equal(queue[2].stateName, "Unknown");
  assert.equal(queue[2].stateGroup, "unstarted");
  assert.equal(queue[4].stateGroup, "unstarted");
  assert.deepEqual(filterWorkQueue(queue, { query: "OPS-5", project: "all", status: "all", priority: "all" }).map(({ id }) => id), ["5"]);
});

test("a required second page failure rejects the whole read instead of returning a false or partial count", async () => {
  const issues = Array.from({ length: 1001 }, (_, index) => issue(String(index + 1).padStart(4, "0")));
  const failed = fixture({ issues, fail: { name: "issues", page: 1000 } });
  await assert.rejects(readWorkQueue(failed.readers), { message: "fixture unavailable" });
  const retried = await readWorkQueue(fixture({ issues }).readers);
  assert.equal(retried.length, 1001);
});

test("a completed successful read can report a genuinely empty queue", async () => {
  const { readers } = fixture({ issues: [issue("1", { state_id: "complete" })] });
  assert.deepEqual(await readWorkQueue(readers), []);
});

test("the actual reader excludes archived issues, requests stable composite pages, and does not request activity", () => {
  const reader = readFileSync(new URL("../src/app/(main)/dashboard/operations/_components/use-operations-work-queue.ts", import.meta.url), "utf8");
  assert.match(reader, /\.from\("op_issues"\)[\s\S]*?\.is\("archived_at", null\)/);
  assert.match(reader, /\.from\("op_issue_assignees"\)[\s\S]*?\.order\("issue_id"\)\s*\.order\("assignee_key"\)/);
  assert.doesNotMatch(reader, /op_issue_activity|useOperationsOverview|completed_at|created_at/);
});
