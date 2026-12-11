const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const ts = require("typescript");

const source = fs.readFileSync(path.join(__dirname, "../src/webnext/features/pipeline/lib/pipelineLogic.ts"), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const fixtureModule = { exports: {} };
new Function("module", "exports", "require", compiled)(
  fixtureModule, fixtureModule.exports, () => ({}),
);
const { computeAllocationEligibility } = fixtureModule.exports;

test("a void removes eligibility until the replacement is posted", () => {
  const config = { allocationThresholdPct: 30 };
  const before = { grandTotal: 1000, amtPaid: 300 };
  const voided = { ...before, amtPaid: 299.99 };
  assert.deepEqual(computeAllocationEligibility(config, before), {
    paid: 300, target: 300, remaining: 0, complete: true,
  });
  assert.deepEqual(computeAllocationEligibility(config, voided), {
    paid: 299.99, target: 300, remaining: 0.01, complete: false,
  });
});

test("eligibility uses total contract value, the configured rate and a full pesewa", () => {
  const config = { allocationThresholdPct: 31.5 };
  const lead = { grandTotal: 1000.01, netTotal: 900, depositTarget: 270, amtPaid: 315 };
  assert.deepEqual(computeAllocationEligibility(config, lead), {
    paid: 315, target: 315.01, remaining: 0.01, complete: false,
  });
  assert.equal(computeAllocationEligibility(config, { ...lead, amtPaid: 315.01 }).complete, true);
  assert.equal(computeAllocationEligibility(config, { grandTotal: 0, amtPaid: 50 }).complete, false);
});
