import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL("../src/app/(main)/dashboard/operations/_components/" + file, import.meta.url), "utf8");

test("overview retains current status counts and no longer reconstructs badge history from mutable issue fields", () => {
  const src = read("use-operations-overview.ts");
  assert.match(src, /totalOpen: open\.length/);
  assert.match(src, /r\.priority === "high" \|\| r\.priority === "urgent"/);
  assert.match(src, /completedCount: completed\.length/);
  assert.match(src, /const completed = rows\.filter\(\(r\) => r\.stateGroup === "completed"\)/);
  assert.match(src, /createdTrend,/);
  assert.doesNotMatch(src, /weekAgoIso|openAsOfWeekAgo|pctDelta|completedDelta/);
});

test("users can distinguish the current snapshot from historical status", () => {
  const src = read("operations-command-center.tsx");
  assert.match(src, /Marked completed/);
  assert.match(src, /These totals reflect current issue status/);
  assert.match(src, /Past open and priority totals are not available/);
  assert.doesNotMatch(src, /DeltaBadge|delta: data\?/);
});
