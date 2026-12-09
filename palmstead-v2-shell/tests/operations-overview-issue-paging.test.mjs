import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { filterWorkQueue, paginateWorkQueue } from "../src/app/(main)/dashboard/operations/_components/work-queue-data.ts";

const matches = Array.from({ length: 1001 }, (_, i) => ({
  id: String(i), projectId: "project", projectIdentifier: "OPS", sequence_id: i + 1,
  name: "Fictional task", stateGroup: i === 1000 ? "started" : "backlog",
  priority: i === 1000 ? "urgent" : "medium", assignees: [i === 1000 ? "Later assignee" : "Other"],
}));
const filters = { query: "", project: "all", status: "all", priority: "all" };
test("overview can display every filtered issue without mounting more than 25 rows", () => {
  const list = filterWorkQueue(matches, filters);
  assert.equal(paginateWorkQueue(list, 0).rows.length, 25);
  assert.equal(paginateWorkQueue(list, 0).pageCount, 41);
  assert.deepEqual(Array.from({ length: 41 }, (_, page) => paginateWorkQueue(list, page).rows).flat(), matches);
});
test("combined filters search across all pages, including the final item", () => {
  const list = filterWorkQueue(matches, { ...filters, query: "later assignee", status: "started", priority: "urgent" });
  assert.deepEqual(paginateWorkQueue(list, 40).rows, [matches.at(-1)]);
  assert.equal(paginateWorkQueue(list, 40).page, 0);
});
test("overview renders a bounded page with navigation, but keeps the full match count", () => {
  const src = readFileSync(new URL("../src/app/(main)/dashboard/operations/_components/operations-command-center.tsx", import.meta.url), "utf8");
  assert.match(src, /visibleQueue\.rows\.map\(\(issue\)/);
  assert.match(src, /Showing \{visibleQueue\.start\}–\{visibleQueue\.end\} of \{filteredQueue\.length\}/);
  assert.equal([...src.matchAll(/setQueuePage\(0\);/g)].length, 3);
  assert.doesNotMatch(src, /filteredQueue\.map\(\(issue\)/);
});
