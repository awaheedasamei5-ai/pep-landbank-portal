import assert from "node:assert/strict";
import test from "node:test";

import { payoutFridays, splitTransportTarget } from "./transport-split.ts";

test("four and five Friday months reconcile exactly with varied weekly amounts", () => {
  for (const month of ["2026-02", "2026-05"]) {
    const dates = payoutFridays(month);
    const target = 123_457;
    const weeks = splitTransportTarget(target, dates, "adams", month);
    assert.equal(weeks.length, dates.length);
    assert.equal(weeks.reduce((sum, week) => sum + week.amountPesewas, 0), target);
    assert.equal(new Set(weeks.map((week) => week.amountPesewas)).size, dates.length);
    assert.ok(weeks.every((week) => week.amountPesewas > 0));
  }
});

test("a zero target remains an explicit zero and never becomes a paid amount", () => {
  const dates = payoutFridays("2026-05");
  assert.ok(splitTransportTarget(0, dates, "adams", "2026-05").every((week) => week.amountPesewas === 0));
});

test("small targets that cannot vary are rejected", () => {
  const dates = payoutFridays("2026-05");
  assert.throws(() => splitTransportTarget(4, dates, "adams", "2026-05"), /too small/);
});

test("the pattern rotates across months while remaining deterministic", () => {
  const may = splitTransportTarget(100_000, payoutFridays("2026-05"), "adams", "2026-05");
  const july = splitTransportTarget(100_000, payoutFridays("2026-07"), "adams", "2026-07");
  assert.deepEqual(may, splitTransportTarget(100_000, payoutFridays("2026-05"), "adams", "2026-05"));
  assert.notDeepEqual(may.map((week) => week.amountPesewas), july.map((week) => week.amountPesewas));
});

