import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readOperationsReportPages } from "../src/app/(main)/dashboard/operations/reports/_components/operations-report-pages.ts";
const key = ({ id }) => id;
const pageSignal = () => new AbortController().signal;
const record = (id) => ({ id: String(id) });

test("reads the full report even with a provider cap smaller than the requested page", async () => {
  const records = Array.from({ length: 1101 }, (_, idx) => record(idx));
  const offsets = [];
  const actual = await readOperationsReportPages(async (from, to) => {
    offsets.push(from);
    return { data: records.slice(from, Math.min(to + 1, from + 400)), count: records.length, error: null };
  }, key, pageSignal());
  assert.deepEqual(offsets, [0, 400, 800]);
  assert.deepEqual(actual, records);
});

test("stops on missing pages, duplicate keys, changing totals or explicit read errors", async () => {
  for (const later of [
    { data: [], count: 2, error: null },
    { data: [record(1)], count: 2, error: null },
    { data: [], count: 1, error: null },
    { data: null, count: null, error: null },
    { data: null, count: null, error: { message: "read failed" } },
  ]) await assert.rejects(readOperationsReportPages(async (from) => from ? later : { data: [record(1)], count: 2, error: null }, key, pageSignal()));
});

test("a confirmed zero is valid; a cancelled report cannot publish rows", async () => {
  assert.deepEqual(await readOperationsReportPages(async () => ({ data: [], count: 0, error: null }), key, pageSignal()), []);
  const controller = new AbortController();
  await assert.rejects(readOperationsReportPages(async () => {
    controller.abort();
    return { data: [record(1)], count: 1, error: null };
  }, key, controller.signal), { name: "AbortError" });
});

test("schedule exports depend on verified data and Staff scopes remain in the request", () => {
  const ui = readFileSync(new URL("../src/app/(main)/dashboard/operations/reports/_components/operations-schedule-report.tsx", import.meta.url), "utf8");
  assert.match(ui, /data = valid && query\.isSuccess \? query\.data : undefined/);
  assert.match(ui, /function downloadCsv\(\) \{\s*if \(!data\) return/);
  assert.match(ui, /function downloadPdf\(\) \{\s*if \(!data \|\| exporting\) return/);
  assert.match(ui, /query\.eq\("assigned_to", key\)/);
  assert.match(ui, /query\.eq\("staff_key", key\)/);
  assert.match(ui, /query\.refetch\(\)/);
});
