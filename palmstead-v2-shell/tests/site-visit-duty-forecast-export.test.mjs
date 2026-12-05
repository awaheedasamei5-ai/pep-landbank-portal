import assert from "node:assert/strict";
import test from "node:test";
import { decodeRosterForecast, forecastYearRange, rosterForecastCsv } from "../src/webnext/features/site-visits/lib/dutyRosterPreview.ts";

const window = { from: "2026-12-28", through: "2027-01-24" };
const decode = (value) => decodeRosterForecast(value, window.from, window.through);
const row = { week_start: "2027-01-11", manager_name: "=Fictional Manager", state: "projected" };
test("52 Ghana weeks begin on Monday and cover exactly 364 inclusive days across years", () => {
  const dates = forecastYearRange(new Date("2026-12-31T23:59:59Z"));
  assert.deepEqual(dates, {from:"2026-12-28",through:"2027-12-26"});
  assert.equal((Date.parse(dates.through)-Date.parse(dates.from))/86_400_000+1,364);
});

test("projected rows stay provisional and exportable without any confirmed roster rows", () => {
  const rows = decode([row,{week_start:"2026-12-28",manager_name:null,state:"needs_cover",visit_id:"never export"}]);
  const csv = rosterForecastCsv(rows,new Date("2026-12-31T10:00:00Z"));
  assert.match(csv, /"2026-12-28","2027-01-03","","Needs cover - no assignment"/);
  assert.match(csv, /"2027-01-11","2027-01-17","'=Fictional Manager","Projected only - no assignment"/);
  assert.match(csv, /2026-12-31T10:00:00.000Z/);
  assert.doesNotMatch(csv, /never export|visit_id/);
});

test("rejects duplicate weeks, impossible values and unlabeled assignments", () => {
  for (const invalid of [null,[row,row],[{...row,week_start:"2027-01-12"}],[{...row,week_start:"2026-12-21"}],
    [{...row,manager_name:null}],[{...row,state:"assigned"}],[{...row,state:"needs_cover"}]]) {
    assert.throws(()=>decode(invalid),/could not be verified/);
  }
  assert.deepEqual(decode([]),[]);
});
