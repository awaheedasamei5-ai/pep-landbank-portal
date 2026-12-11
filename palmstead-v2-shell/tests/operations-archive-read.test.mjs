import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { paginateArchive, readArchiveLabels, readArchivePages } from "../src/app/(main)/dashboard/operations/_components/operations-archive-data.ts";

const records = (size) => Array.from({ length: size }, (_, i) => ({ id: String(i), name: i === size - 1 ? "Oldest matching item" : "Other item" }));
const fixture = (items, cap = 400) => async (from, to) => ({
  data: items.slice(from, Math.min(to + 1, from + cap)), count: items.length, error: null,
});
const signal = () => new AbortController().signal;

test("both archives cross old cutoffs and a lower provider page cap", async () => {
  const [issues, projects] = await Promise.all([
    readArchivePages(fixture(records(1001)), signal()),
    readArchivePages(fixture(records(301), 100), signal()),
  ]);
  assert.deepEqual([issues.length, projects.length], [1001, 301]);
  assert.equal(issues.find(x => x.name.includes("matching")).id, "1000");
  assert.equal(projects.find(x => x.name.includes("matching")).id, "300");
  assert.equal(paginateArchive(issues, 80).rows[0].id, "1000");
  assert.equal(paginateArchive(projects, 0).rows.length, 25);
  assert.equal(paginateArchive(projects.filter(x => x.name.includes("matching")), 12).rows[0].id, "300");
});

test("a missing page, duplicate, or changing count is an error rather than a partial archive", async () => {
  const first = { data: [{ id: "first" }], count: 2, error: null };
  for (const other of [
    { data: [], count: 2, error: null },
    { data: [], count: 1, error: null },
    { data: [{ id: "first" }], count: 2, error: null },
    { data: null, count: 2, error: new Error("network failed") },
  ]) await assert.rejects(readArchivePages(async (from) => from ? other : first, signal()));
  assert.deepEqual(await readArchivePages(fixture([]), signal()), []);
});

test("metadata reads are bounded and cancelled archive results are discarded", async () => {
  const all = records(154);
  const seen = [];
  const labels = await readArchiveLabels(all.map(x => x.id), (keys, from, to) => {
    seen.push(keys.length);
    return fixture(all.filter(x => keys.includes(x.id)), 35)(from, to);
  }, signal());
  assert.deepEqual(labels, all);
  assert.ok(seen.every(size => size <= 75));
  const controller = new AbortController();
  await assert.rejects(readArchivePages(async () => {
    controller.abort();
    return { data: [], count: 0, error: null };
  }, controller.signal), { name: "AbortError" });
});

test("failed loads show Retry, never a successful empty state, and archive stays Management-only", () => {
  const ui = readFileSync(new URL("../src/app/(main)/dashboard/operations/_components/operations-archive.tsx", import.meta.url), "utf8");
  assert.match(ui, /role === "manager" && state\.profile\.active/);
  assert.match(ui, /<ManagementArchive key=\{managementKey\}/);
  assert.match(ui, /const ready = !loading && !loadFailed/);
  assert.match(ui, /\{ready && filteredProjects\.length === 0 && filteredRows\.length === 0/);
  assert.match(ui, /The archive could not load\.[\s\S]{0,400}Retry/);
});
