import ts from "typescript";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../src/lib/finance/budget-months.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const module = { exports: {} };
vm.runInNewContext(js, { module, exports: module.exports, require: createRequire(import.meta.url) });
const { amountToCents, evenBudgetMonths, monthlyBudgetTotal } = module.exports;

test("explicit even distribution preserves every pesewa", () => {
  for (const annual of ["0.01", "100", "100.01", "120000.00", "999999999.99"]) {
    const months = evenBudgetMonths(annual);
    assert.equal(months.length, 12);
    assert.equal(monthlyBudgetTotal(months), amountToCents(annual));
  }
});

test("invalid, missing and overprecision inputs cannot form a plan", () => {
  for (const value of ["", "-1", "12.345", "1e5", "NaN", "1,000", "1000000000000"]) {
    assert.equal(amountToCents(value), null);
  }
  assert.equal(evenBudgetMonths("0"), null);
  assert.equal(monthlyBudgetTotal(Array(11).fill("1")), null);
  assert.equal(monthlyBudgetTotal([...Array(11).fill("1"), "0.001"]), null);
});

