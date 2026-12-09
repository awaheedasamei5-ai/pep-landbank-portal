import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { loadOperationsProjectTab } from "../src/app/(main)/dashboard/operations/[projectId]/_components/project-tab-loading.ts";

const fixture = () => {
  const calls = [];
  const state = Promise.withResolvers();
  const reads = {
    states: () => { calls.push("states"); return state.promise; },
    labels: async () => { calls.push("labels"); },
    views: async () => { calls.push("views"); },
    issues: async (grouped) => { calls.push(grouped ? "board" : "list"); },
  };
  return { calls, state, reads };
};
const signal = () => new AbortController().signal;

test("List and Board start issues alongside states without waiting for unused reads", async () => {
  for (const [tab, manage] of [["list", false], ["board", true]]) {
    const { calls, state, reads } = fixture();
    const active = loadOperationsProjectTab(tab, manage, reads, signal());
    assert.deepEqual(calls, ["states", tab]);
    state.resolve([]);
    await active;
  }
});

test("saved views and labels only load on their authorized tabs", async () => {
  for (const [tab, manage, expected] of [
    ["views", true, ["views"]], ["settings", true, ["states", "labels"]],
    ["cycles", true, []], ["modules", true, []],
    ["views", false, []], ["settings", false, []], ["board", false, []],
  ]) {
    const { calls, state, reads } = fixture();
    state.resolve([]);
    await loadOperationsProjectTab(tab, manage, reads, signal());
    assert.deepEqual(calls, expected);
  }
});

test("required read failures still reject, and cancelled tabs never start obsolete reads", async () => {
  const failed = fixture();
  failed.state.resolve([]);
  await assert.rejects(loadOperationsProjectTab("list", true, { ...failed.reads, issues: async () => { throw new Error("issues offline"); } }, signal()), /issues offline/);
  const controller = new AbortController();
  const { calls, reads } = fixture();
  controller.abort();
  await assert.rejects(loadOperationsProjectTab("settings", true, reads, controller.signal), { name: "AbortError" });
  assert.deepEqual(calls, []);
});

test("Project checks permissions and identity before starting the selected tab", () => {
  const src = readFileSync(new URL("../src/app/(main)/dashboard/operations/[projectId]/_components/project-issues-screen.tsx", import.meta.url), "utf8");
  assert.match(src, /if \(!nextAccess\.view\) return;[\s\S]*fetchProjectDetails[\s\S]*await loadOperationsProjectTab/);
  assert.match(src, /loading && view !== "list"[\s\S]*<ViewsPanel/);
});
