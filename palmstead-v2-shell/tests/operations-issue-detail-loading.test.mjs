import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { readIssueAccessAfterRecord, verifiedIssueCapabilities } from "../src/app/(main)/dashboard/operations/[projectId]/issues/[issueId]/_components/issue-detail-loading.ts";

const record = { id: "work-a", project_id: "project-a" };
const access = {
  actor_key: "staff-a", actor_role: "agent", can_edit: true,
  can_archive: false, can_restore: false, can_manage_assignments: false,
};

test("edit access waits for the exact issue, not for supporting details", async () => {
  const item = Promise.withResolvers();
  let reads = 0;
  const pending = readIssueAccessAfterRecord(item.promise, record.id, record.project_id, new AbortController().signal, async () => {
    reads++;
    return access;
  });
  assert.equal(reads, 0);
  item.resolve(record);
  assert.equal(await pending, access);
  assert.equal(reads, 1);
});

test("rejected item or unmatched route never starts the access read", async () => {
  const signal = new AbortController().signal;
  const read = () => assert.fail("unexpected access read");
  await assert.rejects(readIssueAccessAfterRecord(Promise.reject(new Error("unavailable")), record.id, record.project_id, signal, read), /unavailable/);
  await assert.rejects(readIssueAccessAfterRecord(Promise.resolve(record), "work-b", record.project_id, signal, read), /route/);
  await assert.rejects(readIssueAccessAfterRecord(Promise.resolve(record), record.id, "project-b", signal, read), /route/);
});

test("leaving before or during the read cannot install outdated permissions", async () => {
  const before = new AbortController();
  before.abort();
  await assert.rejects(readIssueAccessAfterRecord(Promise.resolve(record), record.id, record.project_id, before.signal,
    () => assert.fail("unexpected access read")), { name: "AbortError" });
  const during = new AbortController();
  await assert.rejects(readIssueAccessAfterRecord(Promise.resolve(record), record.id, record.project_id, during.signal, async () => {
    during.abort();
    return access;
  }), { name: "AbortError" });
});

test("capabilities must match this actor and role, and all flags must be explicit", () => {
  assert.equal(verifiedIssueCapabilities(access, "staff-a", "agent"), access);
  assert.throws(() => verifiedIssueCapabilities(access, "staff-b", "agent"), /unavailable/);
  assert.throws(() => verifiedIssueCapabilities(access, "staff-a", "manager"), /unavailable/);
  assert.throws(() => verifiedIssueCapabilities({ ...access, can_manage_assignments: "true" }, "staff-a", "agent"), /unavailable/);
});

test("staff reads and retry remain separate from item readiness and capability verification", () => {
  const ui = readFileSync(new URL("../src/app/(main)/dashboard/operations/[projectId]/issues/[issueId]/_components/issue-detail-screen.tsx", import.meta.url), "utf8");
  const split = ui.indexOf("const issueReady");
  assert.ok(split > 0);
  assert.doesNotMatch(ui.slice(0, split), /from\("profiles"\)/);
  assert.match(ui.slice(split), /if \(!issueReady\) return;[\s\S]*from\("profiles"\)/);
  assert.match(ui, /Retry directory/);
  assert.match(ui, /disabled=\{!capabilities\?\.can_edit \|\| staffStatus !== "ready"\}/);
});
