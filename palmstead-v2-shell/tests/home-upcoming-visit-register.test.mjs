import { strict as assert } from "node:assert";
import { test } from "node:test";
import { homeUpcomingVisitsHref, homeUpcomingVisitsWindow, isUpcomingRegisterVisit } from "../src/webnext/features/site-visits/lib/upcomingVisitWindow.ts";

const visit = { visitDate: "2026-12-29", attended: null, deletedAt: null, agentKey: "staff-a", status: "Pending" };
const start = "2026-12-29";
const week = { ...homeUpcomingVisitsWindow(start), staffKey: "staff-a" };

test("Home opens a seven-day register view that crosses the year boundary", () => {
  assert.equal(homeUpcomingVisitsHref, "/dashboard/site-visits?view=upcoming-week");
  assert.deepEqual(homeUpcomingVisitsWindow(start), { start, until: "2027-01-04" });
  assert.equal(isUpcomingRegisterVisit({ ...visit, visitDate: "2027-01-04" }, start, week), true);
  assert.equal(isUpcomingRegisterVisit({ ...visit, visitDate: "2027-01-05" }, start, week), false);
  assert.equal(isUpcomingRegisterVisit({ ...visit, visitDate: "2027-01-05" }, start), true);
});

test("the drilldown matches the Home scope for staff and Management", () => {
  const other = { ...visit, agentKey: "staff-b" };
  assert.equal(isUpcomingRegisterVisit(visit, start, week), true);
  assert.equal(isUpcomingRegisterVisit(other, start, week), false);
  assert.equal(isUpcomingRegisterVisit(other, start, { ...week, staffKey: null }), true);
});

test("attended, no-shows, cancelled, deleted and past visits do not appear", () => {
  for (const change of [{ attended: true }, { attended: false }, { status: "cANCEllEd" },
    { deletedAt: "2026-12-29" }, { visitDate: "2026-12-28" }]) {
    assert.equal(isUpcomingRegisterVisit({ ...visit, ...change }, start, week), false);
  }
  assert.equal(isUpcomingRegisterVisit({ ...visit, status: null }, start, week), true);
});
