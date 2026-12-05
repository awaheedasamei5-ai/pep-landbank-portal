import assert from "node:assert/strict";
import test from "node:test";
import { dutyScheduleCsv } from "../src/webnext/features/site-visits/lib/dutyScheduleCsv.ts";

test("schedule export uses only published fields, labels the Ghana date, and excludes notes and client data", () => {
  const csv = dutyScheduleCsv([{
    duty_date: "2026-12-09", manager_name: 'Ama "A."', site: "Royal Palm, Tsopoli", status: "submitted",
    note: "private staff note", contact: "client data",
  }]);
  assert.equal(csv, '"Duty date (Ghana)","Site manager","Site","Status"\r\n"2026-12-09","Ama ""A.""","Royal Palm, Tsopoli","Submitted for review"\r\n');
});

test("schedule export does not execute formula-like site or name values", () => {
  const csv = dutyScheduleCsv([{
    duty_date: "2026-12-09", manager_name: " =1+1", site: "\t@function", status: "scheduled",
  }]);
  assert.match(csv, /"' =1\+1","'\t@function"/);
});
