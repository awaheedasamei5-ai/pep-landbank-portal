import assert from "node:assert/strict";
import test from "node:test";
import { describePlanCompletion, parsePlanCompletion } from "../src/app/(main)/dashboard/default/_components/questhabit/plan-completion-evidence.ts";

const day = "2026-12-21";
const ready = { day, status: "ready", planned: 4, confirmed: 1, open: 2, review: 1 };
test("completion details separate confirmed work, open work, and changes needing review", () => {
  const line = describePlanCompletion(parsePlanCompletion(ready, day));
  assert.equal(line, "1 of 4 planned tasks confirmed done. 1 task needs review. 2 still open.");
});

test("a submitted plan and a previous Ghana day never produce a complete or zero result", () => {
  assert.match(describePlanCompletion(parsePlanCompletion({ day, status: "no_plan" }, day)), /No confirmed plan/);
  assert.throws(() => parsePlanCompletion(ready, "2026-12-22"), /another day/);
  assert.throws(() => parsePlanCompletion({ ...ready, planned: 3 }, day), /incomplete/);
  assert.throws(() => parsePlanCompletion({ ...ready, planned: 0, confirmed: 0, open: 0, review: 0 }, day), /incomplete/);
});

test("off cohorts are hidden; calendar review and excused time do not look like misses", () => {
  assert.equal(describePlanCompletion(parsePlanCompletion({ day, status: "off" }, day)), null);
  assert.match(describePlanCompletion(parsePlanCompletion({ day, status: "paused" }, day)), /does not count/);
  assert.match(describePlanCompletion(parsePlanCompletion({ day, status: "calendar_review" }, day)), /Nothing counts as missed/);
});
