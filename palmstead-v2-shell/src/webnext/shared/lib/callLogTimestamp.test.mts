import { formatCallLogTimestamp } from "./callLogTimestamp.ts";
import assert from "node:assert/strict";
import test from "node:test";

test("shows a readable Accra date and time and preserves a zoned machine timestamp", () => {
  assert.deepEqual(formatCallLogTimestamp("2026-12-01T03:14:15.918298+00:00"), {
    text: "1 Dec 2026, 03:14",
    dateTime: "2026-12-01T03:14:15.918Z",
  });
});

test("honors explicit offsets on either side of Accra midnight", () => {
  assert.deepEqual(formatCallLogTimestamp("2026-12-01T00:09:00+01:00"), {
    text: "30 Nov 2026, 23:09",
    dateTime: "2026-11-30T23:09:00.000Z",
  });
  assert.equal(formatCallLogTimestamp("2026-11-30T18:00:00-06:00")?.text, "1 Dec 2026, 00:00");
});

test("unknown and invalid timestamps never get a guessed time or machine value", () => {
  for (const value of [
    null,
    undefined,
    "",
    "2026-12-01",
    "2026-12-01T15:02:00",
    "2026-02-29T19:00:00Z",
    "2026-12-01T24:00:00Z",
    "2026-12-01T19:00:00+24:00",
    "unknown",
  ]) {
    assert.equal(formatCallLogTimestamp(value), null, String(value));
  }
  assert.equal(formatCallLogTimestamp("2024-02-29T19:00:00Z")?.text, "29 Feb 2024, 19:00");
});
