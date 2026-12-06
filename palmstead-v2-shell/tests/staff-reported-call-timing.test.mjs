import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accraDayKey,
  formatAccraLoggedAt,
  formatDurationMinutes,
  formatStaffReportedCallTiming,
  isCallActivity,
  parseStaffReportedCallTiming,
} from "../src/webnext/shared/lib/callTiming.ts";

const now = new Date("2026-12-05T18:00:00Z");
const sameDay = { date: "2026-12-04", start: "10:22", end: "10:39", endDate: "" };

test("date and Ghana start/end persist independently from when an entry was logged", () => {
  const result = parseStaffReportedCallTiming(sameDay, now);
  assert.deepEqual(result, {
    ok: true,
    timing: {
      startedAt: "2026-12-04T10:22:00.000Z",
      endedAt: "2026-12-04T10:39:00.000Z",
      durationMinutes: 17,
    },
  });
  assert.deepEqual(
    formatStaffReportedCallTiming(result.timing.startedAt, result.timing.endedAt),
    { date: "4 Dec 2026, 10:22", end: "10:39", duration: "17 min" },
  );
  assert.equal(formatAccraLoggedAt(now.toISOString()), "5 Dec 2026, 18:00");
  assert.equal(accraDayKey("2026-12-05T23:30:00-08:00"), "2026-12-06");
});

test("crossing midnight requires a reported second date, never a guessed next day", () => {
  const overnight = { ...sameDay, start: "23:53", end: "00:01" };
  assert.equal(parseStaffReportedCallTiming(overnight, now).ok, false);
  const result = parseStaffReportedCallTiming({ ...overnight, endDate: "2026-12-05" }, now);
  assert.equal(result.ok, true);
  assert.equal(result.timing.durationMinutes, 8);
  assert.equal(formatStaffReportedCallTiming(result.timing.startedAt, result.timing.endedAt).end, "5 Dec 2026, 00:01");
});

test("invalid, future, missing, rolled-over or reversed times are rejected", () => {
  for (const patch of [
    { date: "" }, { end: "" }, { date: "2025-02-29" }, { endDate: "2026-12-32" },
    { end: "24:00" }, { end: "10:61" }, { start: "1:00" }, { end: "10:21" },
    { date: "2026-12-05", end: "18:01" }, { endDate: "2026-12-06" },
  ]) {
    assert.equal(parseStaffReportedCallTiming({ ...sameDay, ...patch }, now).ok, false, JSON.stringify(patch));
  }
  assert.equal(parseStaffReportedCallTiming({ ...sameDay, date: "2024-02-29" }, now).ok, true);
  assert.equal(parseStaffReportedCallTiming({ ...sameDay, date: "2026-12-05", end: "18:00" }, now).ok, true);
});

test("historical time is unknown; no occurrence or duration is synthesized", () => {
  assert.equal(formatStaffReportedCallTiming(undefined, undefined), null);
  assert.equal(formatStaffReportedCallTiming("2026-12-01T12:00:00Z", null), null);
  assert.equal(formatStaffReportedCallTiming("2026-12-01T12:00:00Z", "2026-12-01T12:00:23Z"), null);
  assert.equal(formatStaffReportedCallTiming("2026-12-01T12:00:00Z", "2026-12-01T13:14:00Z").duration, "1 hr 14 min");
  assert.equal(formatDurationMinutes(0), "Same minute");
  assert.equal(formatAccraLoggedAt("unknown"), null);
  assert.equal(accraDayKey("unknown"), "");
  assert.equal(accraDayKey(null), "");
});

test("call metrics distinguish calls and historical phone updates from unrelated contacts", () => {
  assert.equal(isCallActivity({ action: "Call", method: "WhatsApp" }), true);
  assert.equal(isCallActivity({ action: "Pipeline update", method: " Phone Call " }), true);
  assert.equal(isCallActivity({ action: "WhatsApp message", method: "WhatsApp" }), false);
  assert.equal(isCallActivity({ action: "Stage changed", method: "Phone" }), false);
  assert.equal(isCallActivity({ action: null, method: null }), false);
});
