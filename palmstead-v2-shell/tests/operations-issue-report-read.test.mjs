import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readOperationsReportBatches } from "../src/app/(main)/dashboard/operations/reports/_components/operations-report-pages.ts";

const records = Array.from({ length: 1101 }, (_, index) => ({ id: String(index).padStart(4, "0") }));
test("large assigned issue sets use bounded filters and retain every visible issue once", async () => {
  const observed = [];
  const ids = records.map((row) => row.id);
  const out = await readOperationsReportBatches([...ids.slice().reverse(), ids[0]], async (keys, from, to) => {
    observed.push(keys.length);
    const visible = records.filter((row) => keys.includes(row.id) && row.id !== "0300");
    return { data: visible.slice(from, Math.min(from + 40, to + 1)), count: visible.length, error: null };
  }, new AbortController().signal);
  assert.deepEqual(out, records.filter((row) => row.id !== "0300"));
  assert.ok(observed.every((count) => count <= 75));
  assert.ok(observed.length > 14);
});

test("a failed issue batch rejects the entire report without returning prior batches", async () => {
  await assert.rejects(readOperationsReportBatches(records.map((row) => row.id), async (keys) => {
    if (keys.includes("0150")) return { data: null, count: null, error: { message: "batch failed" } };
    return { data: keys.map((id) => ({ id })), count: keys.length, error: null };
  }, new AbortController().signal), /batch failed/);
});

test("the main report checks completeness, keeps Staff scopes and leaves Schedule usable independently", () => {
  const ui = readFileSync(new URL("../src/app/(main)/dashboard/operations/reports/_components/operations-reports-screen.tsx", import.meta.url), "utf8");
  assert.match(ui, /order\("issue_id"\)\.order\("assignee_key"\)/);
  assert.match(ui, /query\.eq\("assignee_key", agentKey\)/);
  assert.match(ui, /issueQuery\(\)\.in\("id", ids\)/);
  assert.match(ui, /data = profileKey && query\.isSuccess \? query\.data : undefined/);
  assert.equal([...ui.matchAll(/(?:function downloadCsv|function downloadSummaryCsv|function downloadPdf)\(\) \{\s+if \(!data \|\| error/g)].length, 3);
  assert.match(ui, /Retry issue report/);
  assert.match(ui, /\)\}\s*\{profileKey && start <= end && <OperationsScheduleReport/);
});
