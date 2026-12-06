/* Offline browser test of the actual Sales wrapper and Collections panel with fictional data. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const { chromium, expect } = require("@playwright/test");

const root = path.resolve(__dirname, "../src");
const dir = path.join(root, "app/(main)/dashboard/default/_components");
const chartCss = fs.readFileSync(path.join(dir, "home-collections-chart.module.css"), "utf8");
const workspaceCss = fs.readFileSync(path.join(dir, "home-workspace.module.css"), "utf8");
function cssModule(css) {
  return { default: Object.fromEntries([...css.matchAll(/\.([a-zA-Z]\w*)/g)].map(([, key]) => [key, key])) };
}
function load(file, mocks = {}) {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", outputText)(mod, mod.exports, (key) => Object.hasOwn(mocks, key) ? mocks[key] : require(key));
  return mod.exports;
}
const months = load(path.join(root,"lib/palmstead/home-reporting-period.ts"));
const format = load(path.join(root,"lib/palmstead/format.ts"));
const currency = load(path.join(dir,"home-currency.ts"), { "@/lib/palmstead/format": format });
assert.equal(currency.homeCedi(1234567.89), "GH₵ 1,234,568");
const period = "2026-12";
const point = (month, i) => ({ month, collected: [300, 0, -100, 900, 3500, 721.18][i] });
const rows = months.homeCollectionsPeriod(period).months.map(point);

function pageMarkup(manager, query) {
  const chart = load(path.join(dir,"performance-overview.tsx"), {
    "@/lib/palmstead/home-reporting-period": months,
    "./home-currency":currency,
    "@/lib/palmstead/use-manager-overview": { useOverviewCollections: () => ({ period, ...query }) },
    "./home-collections-chart.module.css": cssModule(chartCss),
  });
  const { HomeSales } = load(path.join(dir,"home-sales.tsx"), {
    "./performance-overview":chart,
    "./metric-cards":{ MetricCards: () => React.createElement("h2", null, "Sales metrics fixture") },
    "./subscriber-overview":{ SubscriberOverview: () => React.createElement("h2", null, "Pipeline at a glance fixture") },
    "@/stores/auth/auth-store":{ useAuthStore: (select) => select({ profile: { role: manager ? "manager" : "agent" } }) },
    "./home-workspace.module.css":cssModule(workspaceCss),
  });
  return renderToStaticMarkup(React.createElement(HomeSales));
}

(async () => {
  for (const [width, scale, manager] of [[320,2,false],[390,1,true],[1440,1,true]]) {
    const browser = await chromium.launch({ executablePath: process.env.PALMSTEAD_CHROMIUM_EXECUTABLE || undefined,
      args: ["--no-sandbox", "--disable-dev-shm-usage", "--no-zygote", "--single-process"] });
    try {
      const page = await browser.newPage({ viewport: { width, height: 960 }, offline: true, reducedMotion: "reduce" });
      const render = (query) => page.setContent(`<style>:root{font-size:${scale*16}px;--card:white;--border:#ddd;--ring:#007d53;--muted-foreground:#505050;--primary:#146b50;--foreground:#111;--destructive:#b9262f}*{box-sizing:border-box}h1,h2,h3,p{margin:0}body{margin:0;padding:12px;font-family:system-ui}${workspaceCss}${chartCss}</style>${pageMarkup(manager,query)}`);
      await render({ data: rows });
      await expect(page.getByRole("heading", { name: manager ? "Company Sales Overview" : "My Sales Overview", exact: true })).toBeVisible();
      await expect(page.getByText(currency.homeCedi(721.18), { exact:true }).first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      const session = await page.context().newCDPSession(page);
      await session.send("DOM.enable");
      await session.send("CSS.enable");
      const { root: { nodeId } } = await session.send("DOM.getDocument");
      const amount = await session.send("DOM.querySelector", { nodeId, selector: ".amount" });
      const { fonts } = await session.send("CSS.getPlatformFontsForNode", { nodeId: amount.nodeId });
      assert.ok(fonts.some((font) => font.isCustomFont && font.glyphCount === 1), "the bundled font painted the cedi sign offline");
      await session.detach();
      await expect(page.locator(".plot .axis")).toHaveAttribute("aria-hidden", "true");
      if (scale === 2) await expect(page.locator(".plot")).toBeHidden();
      else {
        await expect(page.locator(".plot")).toBeVisible();
        const bar = await page.locator('.bar[data-negative="true"]').boundingBox();
        const zero = await page.locator(".zero").first().boundingBox();
        assert.ok(Math.abs(bar.y - zero.y) < 2, "negative starts on the zero line");
        await expect(page.getByRole("button",{name:`December 2026: ${currency.homeCedi(721.18)}`})).toHaveAttribute("aria-pressed","true");
      }
      const details = page.locator("summary");
      await details.focus();
      await page.keyboard.press("Enter");
      await expect(page.getByText(currency.homeCedi(-100),{exact:true})).toBeVisible();
      await expect(page.getByText("So far", {exact:true})).toBeVisible();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      await render({ data: rows.map((row) => ({...row,collected:0})) });
      await expect(page.getByText(/totalled zero/)).toBeVisible();
      await render({ data: rows, isError:true });
      await expect(page.getByText("Unavailable",{exact:true})).toBeVisible();
      await expect(page.getByRole("button",{name:"Retry"})).toBeEnabled();
      await expect(page.locator(".plot")).toHaveCount(0);
      await expect(page.getByText(currency.homeCedi(721.18),{exact:true})).toHaveCount(0);
      await render({ data: rows, isPaused:true });
      await expect(page.getByRole("button",{name:"Retry"})).toBeDisabled();
      await page.close();
      console.log(`${width}px at ${scale*100}%: layout, exact amounts, true zero and failed reads passed.`);
    } finally { await browser.close(); }
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
