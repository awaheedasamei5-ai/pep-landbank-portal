import assert from "node:assert/strict";
import test from "node:test";
import { planDutyRotation } from "../src/webnext/features/site-visits/lib/dutyRotation.ts";

const staff = (id, overrides = {}) => ({
  id, active: true, unavailable: new Set(), dutyDays: 0, weekendDays: 0, lastDutyDate: null, ...overrides,
});
const slot = (id, date, status = "confirmed") => ({ id, date, site: "Test site", status });

test("empty weeks and provisional or cancelled outings do not consume a turn", () => {
  const rows = planDutyRotation([
    slot("tentative", "2026-12-09", "tentative"),
    slot("cancelled", "2026-12-13", "cancelled"),
    slot("confirmed", "2026-12-23"),
  ], [staff("A"), staff("B")], []);
  assert.deepEqual(rows.map(({ managerId, state }) => [managerId, state]), [
    [null, "tentative"], [null, "cancelled"], ["A", "assigned"],
  ]);
});

test("carries workload across years and prefers less weekend duty when total workloads tie", () => {
  const rows = planDutyRotation([slot("s", "2027-01-03")], [
    staff("A", { dutyDays: 11, weekendDays: 8 }),
    staff("B", { dutyDays: 11, weekendDays: 4 }),
    staff("C", { dutyDays: 12, weekendDays: 1 }),
  ], []);
  assert.equal(rows[0].managerId, "B");
  assert.equal(rows[0].week, "2026-12-28");
});

test("repeated Wednesdays and Sundays balance exact duty counts across one year", () => {
  const slots = [];
  for (let i = 0; i < 365; i++) {
    const day = new Date(Date.UTC(2027, 0, i + 1));
    if ([0, 3].includes(day.getUTCDay())) slots.push(slot(String(i), day.toISOString().slice(0, 10)));
  }
  const people = ["A", "B", "C", "D", "E"].map((id) => staff(id));
  const result = planDutyRotation(slots, people, []);
  const counts = people.map(({id}) => result.filter((row) => row.managerId === id).length);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 2);
  assert.deepEqual(planDutyRotation(slots.toReversed(), people.toReversed(), []), result);
});

test("does not assign inactive staff, approved leave, or two simultaneous outings", () => {
  const day = "2026-12-06";
  const rows = planDutyRotation([slot("1", day), slot("2", day), slot("3", day)], [
    staff("A", { unavailable: new Set([day]) }), staff("B"), staff("C", { active: false }),
  ], []);
  assert.deepEqual(rows.map(({ managerId, state }) => [managerId, state]), [
    ["B", "assigned"], [null, "uncovered"], [null, "uncovered"],
  ]);
});

test("published duty stays with its manager, with cancellation and conflict flagged instead of silently reassigned", () => {
  const date = "2026-12-09";
  const rows = planDutyRotation([slot("a", date), slot("b", date), slot("c", "2026-12-13", "cancelled")], [
    staff("A"), staff("B"),
  ], [{ slotId: "a", managerId: "A", date }, { slotId: "c", managerId: "A", date: "2026-12-13" }]);
  assert.deepEqual(rows.map(({ managerId, state }) => [managerId, state]), [
    ["A", "published"], ["B", "assigned"], ["A", "needs_review"],
  ]);
});

test("duplicate input and impossible dates fail rather than publishing a misleading roster", () => {
  assert.throws(() => planDutyRotation([slot("a", "2026-02-29")], [staff("A")], []), /Invalid duty date/);
  assert.throws(() => planDutyRotation([slot("a", "2026-03-01"), slot("a", "2026-03-08")], [staff("A")], []), /Duplicate/);
});

test("an approved leave that follows publication surfaces a cover conflict", () => {
  const date = "2026-12-13";
  const result = planDutyRotation([slot("a", date)], [
    staff("A", { unavailable: new Set([date]) }), staff("B"),
  ], [{ slotId: "a", managerId: "A", date }]);
  assert.equal(result[0].state, "needs_review");
  assert.equal(result[0].managerId, "A");
});

test("same manager covers confirmed visits in a week unless they are unavailable", () => {
  const wed = "2026-12-09";
  const sun = "2026-12-13";
  const slots = [slot("wed", wed), slot("sun", sun)];
  assert.deepEqual(planDutyRotation(slots, [staff("A"), staff("B")], []).map(r => r.managerId), ["A", "A"]);
  assert.deepEqual(planDutyRotation(slots, [
    staff("A", { unavailable: new Set([sun]) }), staff("B"),
  ], []).map(r => r.managerId), ["A", "B"]);
});
