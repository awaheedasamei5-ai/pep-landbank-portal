import assert from "node:assert/strict";
import test from "node:test";
import { decodeRosterRows, rosterPreviewCsv, rosterRange } from "../src/webnext/features/site-visits/lib/dutyRosterPreview.ts";

test("four-week window includes current Ghana Monday across month and year boundaries", () => {
  const instant = new Date("2027-01-03T23:59:00Z");
  assert.deepEqual(rosterRange(0, instant), {from:"2026-12-28",through:"2027-01-24"});
  assert.deepEqual(rosterRange(4, instant), {from:"2027-01-25",through:"2027-02-21"});
});
test("exports only roster metadata and distinct assigned/awaiting states", () => {
  const rows = decodeRosterRows([
    {duty_date:"2026-12-09",site:"=Test",slot_time:"08:00:00",manager_name:null,status:"confirmed",private_client:"not exported"},
    {duty_date:"2026-12-13",site:"Test",slot_time:"11:30",manager_name:"Fictional staff",status:"assigned"},
  ],"2026-12-07","2026-12-31");
  assert.match(rosterPreviewCsv(rows), /"08:00","'=Test","","Confirmed · awaiting assignment"/);
  assert.match(rosterPreviewCsv(rows), /"11:30","Test","Fictional staff","Assigned"/);
  assert.doesNotMatch(rosterPreviewCsv(rows), /private|not exported/);
});
test("empty rows are accepted, malformed, out-of-window and duplicate slots fail closed", () => {
  const decode = (rows) => decodeRosterRows(rows,"2026-12-07","2026-12-31");
  const first = {duty_date:"2026-12-13",site:"Test",slot_time:"11:30",manager_name:"Fictional staff",status:"assigned"};
  assert.deepEqual(decode([]),[]);
  assert.throws(() => decode(null));
  assert.throws(() => decode([{...first,duty_date:"2026-12-01"}]));
  assert.throws(() => decode([{...first,manager_name:null}]));
  assert.throws(() => decode([first,{...first,slot_time:"11:30:00"}]));
});
