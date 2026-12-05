import assert from "node:assert/strict";
import { buildTransportCsv, previousTransportMonth } from "./transport-export.ts";

assert.equal(previousTransportMonth("2027-01"), "2026-12");
assert.equal(previousTransportMonth("2026-12"), "2026-11");
assert.throws(() => previousTransportMonth("2026-13"));

const dates = ["2027-01-01", "2027-01-08", "2027-01-15", "2027-01-22", "2027-01-29"];
const base = { month: "2027-01", dates, generatedBy: "Finance", scope: "management" as const,
  rows: [{ profileId: "adams", name: '=HYPERLINK("bad")', targetPesewas: 50000,
    weeklyPesewas: [8000, 9000, 10000, 11000, 12000], paidWeeklyPesewas: [8000, 4000, 0, 0, 0] }] };
const approved = buildTransportCsv({ ...base, status: "approved" }, { adams: 60000 });
assert.match(approved, /recorded_paid_total_ghs/);
assert.match(approved, /"120.00","380.00"/);
assert.match(approved, /"-100.00"/);
assert.match(approved, /"'=HYPERLINK\(""bad""\)"/);

const planning = buildTransportCsv({ ...base, status: "planning" }, { adams: null });
assert.doesNotMatch(planning, /recorded_paid_total_ghs/);
assert.match(planning, /"","500.00",""/);
assert.throws(() => buildTransportCsv({ ...base, status: "approved", rows: [{ ...base.rows[0], paidWeeklyPesewas: undefined }] }, { adams: null }));

