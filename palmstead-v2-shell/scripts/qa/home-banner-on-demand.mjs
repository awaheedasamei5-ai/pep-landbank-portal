import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../../src/app/(main)/dashboard/default/_components/banner-overview.tsx", import.meta.url), "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const icon = () => null;
const Map = () => null;
const jsx = (type, props) => ({ type, props });

function fixture(fail = false) {
  const state = [];
  const effects = [];
  let index = 0;
  let imports = 0;
  const React = {
    useState(initial) {
      const slot = index++;
      if (!(slot in state)) state[slot] = initial;
      return [state[slot], (change) => { state[slot] = typeof change === "function" ? change(state[slot]) : change; }];
    },
    useEffect(effect) { effects.push(effect); },
    useMemo(build) { return build(); },
  };
  const stubs = {
    react: React, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: Symbol("fragment") },
    "@/app/(main)/dashboard/_components/portal-route-link": { default: "route-link" },
    "lucide-react": { ArrowUpRight: icon, ListFilter: icon, MapPinned: icon },
    "@/components/ui/button": { Button: "button" },
    "@/components/ui/card": { Card: "card", CardContent: "card-content" },
    "./home-banner-footprint.module.css": { default: {} },
    "./use-home-banner-footprint": { useHomeBannerFootprint: () => ({ data: [{ id: "fictional", name: "Fixture", area: "Accra", status: "placed", lat: 5.6, lng: -0.2 }] }) },
    "@/webnext/features/banners/lib/bannerLogic": { BANNER_STATUS: { placed: { label: "Perfect condition" } }, validBannerCoordinates: () => true },
  };
  const exports = {};
  runInNewContext(compiled, {
    exports, require(name) {
      if (name === "./home-banner-mini-map") {
        imports++;
        if (fail) throw new Error("Chunk unavailable");
        return { HomeBannerMiniMap: Map };
      }
      assert.ok(name in stubs, `Unexpected eager dependency: ${name}`);
      return stubs[name];
    },
  });
  const render = () => { index = 0; return exports.BannerOverview(); };
  return { render, imports: () => imports };
}

function walk(item, pred) {
  if (Array.isArray(item)) return item.flatMap((child) => walk(child, pred));
  if (item == null || typeof item !== "object") return pred(item) ? [item] : [];
  return [...(pred(item) ? [item] : []), ...walk(item.props?.children, pred)];
}

function click(tree, label) {
  const [button] = walk(tree, (item) => item?.type === "button" && walk(item.props.children, (child) => child === label).length > 0);
  assert.ok(button, `Missing ${label}`);
  button.props.onClick();
}
const has = (tree, label) => walk(tree, (item) => item === label).length > 0;
const mapMounted = (tree) => walk(tree, (item) => item?.type === Map).length > 0;
const settle = () => new Promise(setImmediate);

test("Home summary and Browse banners do not import or mount the map", async () => {
  const app = fixture();
  const initial = app.render();
  assert.equal(app.imports(), 0);
  click(initial, "Browse banners");
  assert.equal(has(app.render(), "Fixture"), true);
  await settle();
  assert.equal(app.imports(), 0);
  assert.equal(mapMounted(app.render()), false);
});

test("Show map loads one bundle and reuses it when reopened", async () => {
  const app = fixture();
  click(app.render(), "Show map");
  assert.equal(has(app.render(), "Loading map…"), true);
  await settle();
  assert.equal(app.imports(), 1);
  assert.equal(mapMounted(app.render()), true);
  click(app.render(), "Hide map");
  assert.equal(mapMounted(app.render()), false);
  click(app.render(), "Show map");
  assert.equal(mapMounted(app.render()), true);
  assert.equal(app.imports(), 1);
});

test("Closing the map while it loads keeps it unmounted", async () => {
  const app = fixture();
  click(app.render(), "Show map");
  click(app.render(), "Hide map");
  await settle();
  assert.equal(app.imports(), 1);
  assert.equal(mapMounted(app.render()), false);
  click(app.render(), "Show map");
  assert.equal(mapMounted(app.render()), true);
});

test("A map bundle failure leaves coverage statistics and Browse banners available", async () => {
  const app = fixture(true);
  click(app.render(), "Show map");
  await settle();
  assert.equal(has(app.render(), "Could not load this map. Use Browse banners or Open coverage map."), true);
  assert.equal(has(app.render(), "Banner Footprint"), true);
  click(app.render(), "Browse banners");
  assert.equal(has(app.render(), "Fixture"), true);
});
