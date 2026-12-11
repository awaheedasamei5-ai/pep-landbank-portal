import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readProjectRelationships, readVerifiedProjectPages } from "../src/openplane/web/services/issue/project-issue-reading.ts";

const rows = Array.from({ length: 1001 }, (_, i) => ({ id: String(i), state: i === 1000 ? "completed" : "open" }));
const abortSignal = () => new AbortController().signal;
const fixture = (records, cap = 400) => (from, to) => Promise.resolve({
  data: records.slice(from, Math.min(from + cap, to + 1)),
  count: records.length,
  error: null,
});
test("ordered project reads keep the oldest completed issue past the old provider cap", async () => {
  const full = await readVerifiedProjectPages(fixture(rows), row => row.id, abortSignal());
  assert.deepEqual(full, rows);
  assert.deepEqual(full.filter(row => row.state === "completed").map(row => row.id), ["1000"]);
});
test("relation reads use bounded batches and recover capped child rows without confusing distinct children", async () => {
  const ids = rows.map(row => row.id);
  const children = rows.map((row, i) => ({ id: "child-" + i, parent: i < 600 ? "0" : row.id }));
  const result = await readProjectRelationships(ids, (chunk, from, to) => {
    assert.ok(chunk.length <= 75);
    return fixture(children.filter(row => chunk.includes(row.parent)), 100)(from, to);
  }, row => row.id, abortSignal());
  assert.equal(result.length, children.length);
  assert.equal(result.filter(row => row.parent === "0").length, 600);
});
test("join read failure, changed counts and aborted reads refuse incomplete results", async () => {
  await assert.rejects(readProjectRelationships(["1"], async () => ({
    data: null, count: null, error: { message: "Unavailable" },
  }), row => row.id, abortSignal()), /could not be verified/);
  await assert.rejects(readVerifiedProjectPages(async from => ({
    data: rows.slice(from, from + 400), count: rows.length + Number(from > 0), error: null,
  }), row => row.id, abortSignal()), /could not be verified/);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(readVerifiedProjectPages(() => assert.fail("aborted read continued"), row => row.id, controller.signal), { name: "AbortError" });
});
test("List and Board use the verified project path and surface Retry", () => {
  const at = path => readFileSync(new URL("../src/" + path, import.meta.url), "utf8");
  const store = at("openplane/web/store/issue/project/issue.store.ts");
  const service = at("openplane/web/services/issue/issue.service.ts");
  const screen = at("app/(main)/dashboard/operations/[projectId]/_components/project-issues-screen.tsx");
  assert.match(store, /verifyProjectPages: true/);
  assert.match(service, /\.is\("archived_at", null\)\.order\("sort_order"\)\.order\("id"\)/);
  assert.equal([...service.matchAll(/readProjectRelationships</g)].length, 4);
  assert.match(screen, /!loading && loadError[\s\S]{0,450}Retry project/);
  assert.match(screen, /issue\.project_id !== projectId/);
  assert.match(screen, /onRefreshError=/);
});
