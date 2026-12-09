import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const folder = new URL("../../src/app/(main)/dashboard/operations/_components/", import.meta.url);
const source = readFileSync(new URL("operations-deferred-views.tsx", folder), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const settle = () => new Promise(setImmediate);
const cases = [
  ["schedule", "My Schedule", "./my-schedule-screen", "MyScheduleScreen"],
  ["queue", "Work Queue", "./operations-work-queue-page", "OperationsWorkQueuePage"],
  ["audit", "Audit Log", "./operations-audit-log", "OperationsAuditLog"],
  ["archive", "Deleted", "./operations-archive", "OperationsArchive"],
];

const commandCenterModule = "./operations-command-center";

function setup() {
  const imports = [];
  const exports = {};
  runInNewContext(compiled, { exports, require(name) {
    if (name === commandCenterModule) {
      imports.push(name);
      return { OperationsCommandCenter: ({ onNewProject }) => onNewProject ? onNewProject() : "Read-only Overview fixture" };
    }
    const view = cases.find((entry) => entry[2] === name);
    if (!view) return require(name);
    imports.push(name);
    return { [view[3]]: () => createElement("div", null, `Fixture ${view[1]}`) };
  } });
  return { imports, ...exports };
}

test("the shell defers Overview charts behind the existing grant and only renders the selected tab", async () => {
  const { imports } = setup();
  const shell = readFileSync(new URL("operations-tracker-screen.tsx", folder), "utf8");
  assert.match(shell, /view !== "overview" && <OperationsDeferredView view=\{view\}/);
  assert.doesNotMatch(shell, /from "\.\/operations-command-center"/);
  assert.match(shell, /view === "overview" && \([\s\S]+?projectAccess\.view && <div className="mb-6">\s*<DeferredOperationsCommandCenter\s+onNewProject=\{projectAccess\.manage \?/);
  await settle();
  assert.deepEqual(imports, []);
});

for (const [view, label, module] of cases) {
  test(`${label} opens without downloading the other tabs`, async () => {
    const { imports, OperationsDeferredView } = setup();
    const panel = createElement(OperationsDeferredView, { view });
    assert.ok(renderToString(panel).includes(`Opening ${label}…`));
    await settle();
    assert.deepEqual(imports, [module]);
    assert.match(renderToString(panel), new RegExp(`Fixture ${label}`));
    assert.deepEqual(imports, [module]);
  });
}

test("a tab load error has a tab-specific fallback and doesn't carry into another tab", () => {
  const { OperationsDeferredView } = setup();
  const panel = OperationsDeferredView({ view: "schedule" });
  const other = OperationsDeferredView({ view: "queue" });
  assert.notEqual(panel.key, other.key);
  const failed = new panel.type(panel.props);
  failed.state = panel.type.getDerivedStateFromError();
  assert.match(renderToString(failed.render()), /Could not open My Schedule\. Reload this page or choose another Operations tab/);
  const next = new other.type(other.props);
  assert.equal(next.state.failed, false);
});

test("Overview loads its chart chunk alone and forwards the management-only callback", async () => {
  const { imports, DeferredOperationsCommandCenter } = setup();
  const readOnly = createElement(DeferredOperationsCommandCenter);
  assert.match(renderToString(readOnly), /Opening Overview charts/);
  await settle();
  assert.deepEqual(imports, [commandCenterModule]);
  assert.match(renderToString(readOnly), /Read-only Overview fixture/);
  const manageable = createElement(DeferredOperationsCommandCenter, { onNewProject: () => "New project fixture" });
  assert.match(renderToString(manageable), /New project fixture/);
  assert.deepEqual(imports, [commandCenterModule]);
});
