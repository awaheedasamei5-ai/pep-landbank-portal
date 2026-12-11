import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createBoardMoveRunner, findIssueColumn } from "../src/app/(main)/dashboard/operations/[projectId]/_components/board-move.ts";

test("blocks new moves until the first save and confirmation have both finished", async () => {
  const runner = createBoardMoveRunner();
  const write = Promise.withResolvers();
  const confirmation = Promise.withResolvers();
  const calls = [];
  const args = { isCurrent: () => true, save: () => { calls.push("save"); return write.promise; }, refresh: () => { calls.push("refresh"); return confirmation.promise; } };
  const first = runner.run(args);
  assert.equal(runner.isBusy(), true);
  assert.equal(await runner.run(args), "busy");
  write.resolve();
  await Promise.resolve();
  assert.deepEqual(calls, ["save", "refresh"]);
  assert.equal(await runner.run(args), "busy");
  confirmation.resolve();
  assert.equal(await first, "confirmed");
  assert.equal(runner.isBusy(), false);
});

test("failed writes or ambiguous confirmations require a read, never an automatic second write", async () => {
  const runner = createBoardMoveRunner();
  let saves = 0;
  let refreshes = 0;
  const failed = await runner.run({ isCurrent: () => true, save: async () => { saves++; throw new Error("save failed"); }, refresh: async () => { refreshes++; } });
  assert.equal(failed, "needs-refresh");
  assert.deepEqual([saves, refreshes], [1, 0]);
  const unreadable = await runner.run({ isCurrent: () => true, save: async () => { saves++; }, refresh: async () => { refreshes++; throw new Error("refresh failed"); } });
  assert.equal(unreadable, "needs-refresh");
  assert.deepEqual([saves, refreshes], [2, 1]);
});

test("leaving before confirmation does not reload a different view", async () => {
  const runner = createBoardMoveRunner();
  let active = true;
  const write = Promise.withResolvers();
  const args = { isCurrent: () => active, save: () => write.promise, refresh: () => assert.fail("unexpected reload") };
  const pending = runner.run(args);
  active = false;
  write.resolve();
  assert.equal(await pending, "left-board");
  assert.equal(await runner.run({ ...args, save: () => assert.fail("unexpected write") }), "left-board");
});

test("same-column detection and the Board's guarded, versioned save remain explicit", () => {
  assert.equal(findIssueColumn({ opened: ["a"], done: [] }, "a"), "opened");
  assert.equal(findIssueColumn({ opened: [] }, "a"), undefined);
  const src = readFileSync(new URL("../src/app/(main)/dashboard/operations/[projectId]/_components/issue-kanban-board.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(event\.canceled \|\| !event\.operation\.target\)/);
  assert.match(src, /toStateId === fromStateId/);
  assert.match(src, /state_id: toStateId, updated_at: updatedAt/);
  assert.match(src, /disabled=\{savingMove\}/);
});
