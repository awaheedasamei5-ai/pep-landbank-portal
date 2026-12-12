import { parseBankStatement } from "../supabase/functions/_shared/bank-statement-csv.ts";
import assert from "node:assert/strict";
import { test } from "node:test";

test("parses the archived CSV source including quoted commas", () => {
  assert.deepEqual(
    parseBankStatement('Date,Description,Reference,Amount\r\n2026-12-01,"Bank fee, December",R-1,-10.00\r\n'),
    [{ date: "2026-12-01", description: "Bank fee, December", reference: "R-1", amount: "-10.00" }],
  );
});

test("preserves escaped quotes and line breaks inside quoted descriptions", () => {
  assert.deepEqual(
    parseBankStatement('Date,Description,Reference,Amount\n2026-12-01,"Bank ""service""\ncharge",R-1,-10.00'),
    [{ date: "2026-12-01", description: 'Bank "service"\ncharge', reference: "R-1", amount: "-10.00" }],
  );
});

test("rejects impossible dates and malformed amounts before import", () => {
  assert.throws(() => parseBankStatement("Date,Description,Reference,Amount\n2026-02-30,Fee,R-1,-10.00"), /row 2/);
  assert.throws(() => parseBankStatement("Date,Description,Reference,Amount\n2026-12-01,Fee,R-1,10"), /row 2/);
});

test("rejects nonstatement files and unfinished quoted fields", () => {
  assert.throws(() => parseBankStatement("Name,Price\nA,10"), /CSV columns/);
  assert.throws(
    () => parseBankStatement('Date,Description,Reference,Amount\n2026-12-01,"Fee,R-1,-10.00'),
    /unfinished quoted/,
  );
});

test("rejects misplaced quotes and text after a closed quoted field", () => {
  const header = "Date,Description,Reference,Amount\n";
  assert.throws(() => parseBankStatement(`${header}2026-12-01,Ba"nk fee,R-1,-10.00`), /misplaced quotation/);
  assert.throws(
    () => parseBankStatement(`${header}2026-12-01,"Bank fee"extra,R-1,-10.00`),
    /text after a quoted field/,
  );
});

