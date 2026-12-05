import assert from "node:assert/strict";
import { test } from "node:test";

import { bootstrapOperationsProjects } from "../src/app/(main)/dashboard/operations/_components/operations-project-bootstrap.ts";

function fixture({ view = true, manage = true, permissionError = null } = {}) {
  const calls = [];
  let current = true;
  const deps = {
    getPermission: async (key) => {
      calls.push(key);
      return { data: key.endsWith(".view") ? view : manage, error: permissionError };
    },
    ensureUser: async () => { calls.push("profile"); },
    loadWorkspaces: async () => { calls.push("workspaces"); },
    loadProjects: async () => { calls.push("projects"); },
    setAccess: (value) => { calls.push(value); },
    isCurrent: () => current,
  };
  return { calls, deps, cancel: () => { current = false; } };
}

test("schedule, queue, audit and archive do not bootstrap the project overview", async () => {
  for (const view of ["schedule", "queue", "audit", "archive"]) {
    const { calls, deps } = fixture();
    await bootstrapOperationsProjects(view, deps);
    assert.deepEqual(calls, [], view);
  }
});

test("Overview checks both grants before the dependent network stages, with read-only access retained", async () => {
  const { calls, deps } = fixture({ manage: false });
  await bootstrapOperationsProjects("overview", deps);
  assert.deepEqual(calls, ["operations.projects.view", "operations.projects.manage", { view: true, manage: false }, "profile", "workspaces", "projects"]);
});

test("a manage grant without a view grant does not start protected project reads", async () => {
  const { calls, deps } = fixture({ view: false });
  await bootstrapOperationsProjects("overview", deps);
  assert.deepEqual(calls, ["operations.projects.view", "operations.projects.manage", { view: false, manage: false }]);
});

test("a failed permission read does not establish access or load any projects", async () => {
  const { calls, deps } = fixture({ permissionError: Error("Failed") });
  await assert.rejects(bootstrapOperationsProjects("overview", deps), /Project access could not be checked/);
  assert.deepEqual(calls, ["operations.projects.view", "operations.projects.manage"]);
});

test("leaving Overview while a read is pending stops the remaining stages", async () => {
  const { calls, deps, cancel } = fixture();
  const old = deps.ensureUser;
  deps.ensureUser = async () => { await old(); cancel(); };
  await bootstrapOperationsProjects("overview", deps);
  assert.deepEqual(calls, ["operations.projects.view", "operations.projects.manage", { view: true, manage: true }, "profile"]);
});
