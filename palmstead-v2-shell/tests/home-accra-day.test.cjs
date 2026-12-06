const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const source = fs.readFileSync(path.resolve(__dirname, "../src/app/(main)/dashboard/default/_components/home-accra-day.ts"), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
});
const mod = { exports: {} };
new Function("module", "exports", "require", outputText)(mod, mod.exports, require);
const { getAccraHomeDay, lastHomeScheduleDay, subscribeToAccraHomeDay } = mod.exports;

test("same Ghana day even where the local day is still yesterday", () => {
  const instant = new Date("2026-12-07T00:05:00Z");
  assert.equal(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", day: "numeric" }).format(instant), "6");
  assert.equal(getAccraHomeDay(instant), "2026-12-07");
  assert.equal(getAccraHomeDay(new Date("2026-12-06T23:59:59Z")), "2026-12-06");
});
test("seven inclusive days, including today, across year and leap-day boundaries", () => {
  assert.equal(lastHomeScheduleDay("2026-12-07"), "2026-12-13");
  assert.equal(lastHomeScheduleDay("2026-12-28"), "2027-01-03");
  assert.equal(lastHomeScheduleDay("2028-02-27"), "2028-03-04");
});
test("midnight timer, missed midnight on resume, and listener cleanup", () => {
  const timers = new Map();
  let id = 0;
  let now = Date.parse("2026-12-06T23:59:58Z");
  const browser = Object.assign(new EventTarget(), {
    document: new EventTarget(),
    setTimeout(fn, delay) { timers.set(++id, { fn, delay }); return id; },
    clearTimeout(key) { timers.delete(key); },
  });
  const seen = [];
  const unsubscribe = subscribeToAccraHomeDay(() => seen.push(getAccraHomeDay(new Date(now))), browser, () => now);
  assert.equal(timers.get(id).delay, 2000);
  now += 2000;
  timers.get(id).fn();
  assert.deepEqual(seen, ["2026-12-06", "2026-12-07"]);
  now = Date.parse("2026-12-08T07:15:00Z");
  browser.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(seen.at(-1), "2026-12-08");
  now = Date.parse("2026-12-09T07:15:00Z");
  browser.dispatchEvent(new Event("pageshow"));
  assert.equal(seen.at(-1), "2026-12-09");
  assert.equal(timers.size, 1);
  unsubscribe();
  browser.dispatchEvent(new Event("focus"));
  browser.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(timers.size, 0);
  assert.equal(seen.length, 4);
});
