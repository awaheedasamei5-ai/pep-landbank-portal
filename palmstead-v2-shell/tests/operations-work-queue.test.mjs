import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { filterWorkQueue, paginateWorkQueue, readWorkQueue } from "../src/app/(main)/dashboard/operations/_components/work-queue-data.ts";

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
  const scopedReader = (name, rows, keyField) => async (keys, from, to) => {
    calls.push([name, from, to, keys]);
    if (fail?.name === name && fail?.page === from) return { data: null, error: { message: "fixture unavailable" } };
    return { data: rows.filter(row => keys.includes(row[keyField])).slice(from, to + 1), error: null };
  };
  return {
    calls,
    readers: {
      issues: reader("issues", issues),
      states: reader("states", states),
      assignments: scopedReader("assignments", assignments, "issue_id"),
      projects: reader("projects", [project]),
      profiles: scopedReader("profiles", profiles, "agent_key"),
    },
  };
}

test("paginates over 1,001 issues and keeps assignee names across lookup batches", async () => {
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
  assert.deepEqual(calls.filter(([name]) => name === "issues"), [["issues", 0, 999], ["issues", 1000, 1999]]);
  const scoped = calls.filter(([name]) => name === "assignments" || name === "profiles");
  assert.ok(scoped.every(([, , , keys]) => keys.length <= 100 && keys.length > 0));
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
  const { calls, readers } = fixture({ issues: [issue("1", { state_id: "complete" })] });
  assert.deepEqual(await readWorkQueue(readers), []);
  assert.ok(!calls.some(([name]) => name === "assignments" || name === "profiles"));
});

test("the actual reader excludes archived issues, requests stable composite pages, and does not request activity", () => {
  const reader = readFileSync(new URL("../src/app/(main)/dashboard/operations/_components/use-operations-work-queue.ts", import.meta.url), "utf8");
  assert.match(reader, /\.from\("op_issues"\)[\s\S]*?\.is\("archived_at", null\)/);
  assert.match(reader, /\.from\("op_issue_assignees"\)[\s\S]*?\.order\("issue_id"\)\s*\.order\("assignee_key"\)/);
  assert.match(reader, /\.in\("issue_id", issueIds\)/);
  assert.match(reader, /\.in\("agent_key", assigneeKeys\)/);
  assert.doesNotMatch(reader, /op_issue_activity|useOperationsOverview|completed_at|created_at/);
});

test("only open-issue assignments and their named profiles load; unrelated rows are skipped", async () => {
  const { calls, readers } = fixture({
    issues: [issue("1"), issue("2", { state_id: "complete" }), issue("3", { state_id: "cancel" }), issue("4", { state_id: "hidden" })],
    assignments: [
      { issue_id: "1", assignee_key: "kept" },
      { issue_id: "2", assignee_key: "closed" },
      { issue_id: "3", assignee_key: "cancelled" },
      { issue_id: "4", assignee_key: "not-visible" },
    ],
    profiles: [{ agent_key: "kept", name: "Named Assignee" }, { agent_key: "closed", name: "Not needed" }],
  });
  assert.deepEqual((await readWorkQueue(readers)).map(row => row.assignees), [["Named Assignee"], ["not-visible"]]);
  assert.deepEqual(calls.filter(([name]) => name === "assignments" || name === "profiles"), [
    ["assignments", 0, 999, ["1", "4"]], ["profiles", 0, 999, ["kept", "not-visible"]],
  ]);
});

test("a scoped assignment group's second page preserves results and refuses partial data on error", async () => {
  const payload = {
    issues: [issue("1")],
    assignments: Array.from({length: 1001}, (_, i) => ({issue_id: "1", assignee_key: `staff-${i}`})),
  };
  const { calls, readers } = fixture(payload);
  const queue = await readWorkQueue(readers);
  assert.equal(queue[0].assignees.length, 1001);
  assert.deepEqual(calls.filter(([name]) => name === "assignments"), [
    ["assignments", 0, 999, ["1"]], ["assignments", 1000, 1999, ["1"]],
  ]);
  await assert.rejects(readWorkQueue(fixture({ ...payload, fail: { name: "assignments", page: 1000 } }).readers), { message: "fixture unavailable" });
});

test("leaving the queue after issue reads prevents related lookups", async () => {
  const { calls, readers } = fixture({ issues: [issue("1")] });
  const controller = new AbortController();
  const read = readers.issues;
  readers.issues = async (...args) => {
    const result = await read(...args);
    controller.abort();
    return result;
  };
  await assert.rejects(readWorkQueue(readers, controller.signal), { name: "AbortError" });
  assert.ok(!calls.some(([name]) => name === "assignments" || name === "profiles"));
});

test("display pagination shows 25 rows at once and preserves every issue in order", async () => {
  const issues = Array.from({ length: 1001 }, (_, i) => issue(String(i + 1).padStart(4, "0")));
  const queue = await readWorkQueue(fixture({ issues }).readers);
  const first = paginateWorkQueue(queue, 0);
  assert.deepEqual([first.page, first.pageCount, first.start, first.end], [0, 41, 1, 25]);
  const last = paginateWorkQueue(queue, 80);
  assert.deepEqual([last.page, last.start, last.end, last.rows[0].id], [40, 1001, 1001, "1001"]);
  const all = Array.from({ length: first.pageCount }, (_, p) => paginateWorkQueue(queue, p).rows).flat();
  assert.deepEqual(all, queue);
});

test("search finds issues and assignees on later pages and clamps a narrowed set", async () => {
  const issues = Array.from({ length: 75 }, (_, i) => issue(String(i + 1).padStart(4, "0")));
  const assignments = [{ issue_id: "0075", assignee_key: "staff-75" }];
  const profiles = [{ agent_key: "staff-75", name: "Later Assignee" }];
  const queue = await readWorkQueue(fixture({ issues, assignments, profiles }).readers);
  const filter = { query: "later assignee", project: "all", status: "all", priority: "all" };
  const narrowed = paginateWorkQueue(filterWorkQueue(queue, filter), 2);
  assert.deepEqual([narrowed.page, narrowed.start, narrowed.end, narrowed.rows[0].id], [0, 1, 1, "0075"]);
  const empty = paginateWorkQueue(filterWorkQueue(queue, { ...filter, query: "not present" }), 2);
  assert.deepEqual(empty, { page: 0, pageCount: 1, start: 0, end: 0, rows: [] });
});
