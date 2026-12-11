import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import ts from "typescript";

const require = createRequire(import.meta.url);
const source = readFileSync(new URL("../../src/app/(main)/dashboard/default/_components/orbyn/deferred-charts.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const settle = () => new Promise(setImmediate);

function setup() {
  const imports = [];
  const exports = {};
  runInNewContext(compiled, { exports, require(name) {
    if (name === "./revenue-area-chart") {
      imports.push(name);
      return { RevenueAreaChart: ({ points, showPrior }) => createElement("div", null, `${points[0].period}: ${points[0].revenue} / ${showPrior ? points[0].prior : "hidden"}`) };
    }
    if (name === "./traffic-donut-chart") {
      imports.push(name);
      return { TrafficDonutChart: ({ items, center, caption }) => createElement("div", null, `${center} ${caption} ${items[0].name}`) };
    }
    return require(name);
  } });
  return { imports, ...exports };
}

test("loading Home chart wrappers alone downloads neither chart", async () => {
  const { imports } = setup();
  await settle();
  assert.equal(imports.length, 0);
});

test("Collections reserves its height, then shows unchanged amounts and comparison", async () => {
  const { imports, DeferredRevenueChart } = setup();
  const props = { points: [{ period: "Dec 9", revenue: 215.83, prior: 70 }], showPrior: true };
  const chart = createElement(DeferredRevenueChart, props);
  assert.match(renderToString(chart), /h-\[280px\].*Loading collections chart/);
  await settle();
  assert.deepEqual(imports, ["./revenue-area-chart"]);
  assert.match(renderToString(chart), /Dec 9: 215\.83 \/ 70/);
});

test("Pipeline reserves its height and loads only its own chart", async () => {
  const { imports, DeferredPipelineChart } = setup();
  const chart = createElement(DeferredPipelineChart, {
    items: [{ name: "Fictional owner", value: 75, fill: "blue" }],
    center: "GH₵ 75", caption: "Pipeline value",
  });
  assert.match(renderToString(chart), /h-\[240px\].*Loading pipeline chart/);
  await settle();
  assert.deepEqual(imports, ["./traffic-donut-chart"]);
  assert.match(renderToString(chart), /GH₵ 75 Pipeline value Fictional owner/);
});

test("Each chart’s error fallback points to the unchanged figures outside the chart", () => {
  const { DeferredPipelineChart, DeferredRevenueChart } = setup();
  for (const [create, message] of [[DeferredRevenueChart, /Open Collection amounts below/], [DeferredPipelineChart, /Pipeline figures are listed below/]]) {
    const frame = create({});
    const boundary = new frame.type(frame.props);
    boundary.state = frame.type.getDerivedStateFromError(new Error("Chunk failed"));
    assert.match(renderToString(boundary.render()), message);
  }
});
