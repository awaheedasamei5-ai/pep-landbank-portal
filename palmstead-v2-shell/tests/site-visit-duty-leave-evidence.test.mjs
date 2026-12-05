import assert from "node:assert/strict";
import test from "node:test";
import { validateDutyLeaveEvidence } from "../src/webnext/features/site-visits/lib/dutyLeaveEvidence.ts";

const pair = [{unitId:"u1",reportVersionId:"r1"},{unitId:"u2",reportVersionId:"r2"}];
const units = new Map([
  ["u1",{unitId:"u1",dutyId:"d1",managerId:"m",date:"2026-12-05",verified:true,available:true,attendedVisitIds:["v1"]}],
  ["u2",{unitId:"u2",dutyId:"d2",managerId:"m",date:"2026-12-13",verified:true,available:true,attendedVisitIds:["v2"]}],
]);
const reports = new Map([
  ["r1",{versionId:"r1",reportId:"report-one",dutyId:"d1",authorId:"m",archived:true,hasPrivatePdf:true,coveredAttendedVisitIds:["v1"]}],
  ["r2",{versionId:"r2",reportId:"report-two",dutyId:"d2",authorId:"m",archived:true,hasPrivatePdf:true,coveredAttendedVisitIds:["v2"]}],
]);
const withUnit = fields => new Map([...units, ["u2",{...units.get("u2"),...fields}]]);
const withReport = fields => new Map([...reports, ["r2",{...reports.get("r2"),...fields}]]);

test("two distinct archived Experience reports for verified available duties may be attached across weekends", () => {
  assert.equal(validateDutyLeaveEvidence("m",pair,units,reports),"valid");
});
test("one report, a repeated unit, and the same archived version twice all fail", () => {
  for (const selected of [[pair[0]],[pair[0],pair[0]],[pair[0],{...pair[1],reportVersionId:"r1"}]]) {
    assert.equal(validateDutyLeaveEvidence("m",selected,units,reports),"select_two");
  }
});
test("other person's, reserved, unverified, same date and weekday duties are not eligible", () => {
  for (const fields of [{managerId:"other"},{dutyId:"d1"},{available:false},{verified:false},{date:"2026-12-05"},{date:"2026-12-09"}]) {
    assert.equal(validateDutyLeaveEvidence("m",pair,withUnit(fields),reports),"duty_unavailable");
  }
});
test("unrelated same-day report, unfinished draft, stale version, missing PDF and other staff's report fail", () => {
  for (const fields of [{dutyId:"other"},{reportId:"report-one"},{archived:false},{versionId:"older"},{hasPrivatePdf:false},{authorId:"other"},{coveredAttendedVisitIds:["unrelated"]}]) {
    assert.equal(validateDutyLeaveEvidence("m",pair,units,withReport(fields)),"report_not_eligible");
  }
});
