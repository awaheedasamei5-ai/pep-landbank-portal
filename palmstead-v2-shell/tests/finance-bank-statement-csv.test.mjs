import assert from "node:assert/strict";
import { test } from "node:test";
import { parseBankStatement } from "../supabase/functions/_shared/bank-statement-csv.ts";

test("parses the archived CSV source including quoted commas", () => {
  assert.deepEqual(
    parseBankStatement('Date,Description,Reference,Amount\r\n2026-12-01,"Bank fee, December",R-1,-10.00\r\n'),
    [{ date: "2026-12-01", description: "Bank fee, December", reference: "R-1", amount: "-10.00" }],
  );
});

test("rejects impossible dates and malformed amounts before import", () => {
  assert.throws(() => parseBankStatement("Date,Description,Reference,Amount\n2026-02-30,Fee,R-1,-10.00"), /row 2/);
  assert.throws(() => parseBankStatement("Date,Description,Reference,Amount\n2026-12-01,Fee,R-1,10"), /row 2/);
});

test("rejects nonstatement files and unfinished quoted fields", () => {
  assert.throws(() => parseBankStatement("Name,Price\nA,10"), /CSV columns/);
  assert.throws(() => parseBankStatement('Date,Description,Reference,Amount\n2026-12-01,"Fee,R-1,-10.00'), /unfinished quoted/);
});

