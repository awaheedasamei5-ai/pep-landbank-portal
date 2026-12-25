import assert from "node:assert/strict";
import { buildTransportInstructionRows, maskTransportAccount } from "./transport-instruction.ts";

const report = { month: "2026-12", dates: ["2026-12-04", "2026-12-11", "2026-12-18", "2026-12-25"],
  scope: "management" as const, generatedBy: "Finance", status: "approved" as const, reference: "run-1",
  rows: [{ profileId: "adams", name: "Adams", targetPesewas: 50000,
    weeklyPesewas: [11000, 12000, 13000, 14000], paidWeeklyPesewas: [11000, 2000, 0, 0] }] };
const rows = buildTransportInstructionRows(report, { adams: {
  profile_key: "adams", bank_name: "Example Bank", bank_account_number: "1234567890",
} });
assert.equal(rows.length, 4);
assert.equal(rows[0].ready, false);
assert.equal(rows[0].reason, "Already settled");
assert.equal(rows[1].outstandingPesewas, 10000);
assert.equal(rows[1].ready, true);
assert.equal(rows[1].account, "XXXXXX7890");
assert.equal(maskTransportAccount(null), "Missing");
assert.equal(buildTransportInstructionRows(report, {})[1].ready, false);
assert.throws(() => buildTransportInstructionRows({ ...report, status: "draft" }, {}));
assert.throws(() => buildTransportInstructionRows({ ...report, rows: [{ ...report.rows[0], paidWeeklyPesewas: [12000, 0, 0, 0] }] }, {}));
