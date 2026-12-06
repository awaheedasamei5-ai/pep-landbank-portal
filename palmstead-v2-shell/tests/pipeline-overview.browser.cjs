// Component-level Chromium check with fictional data. No app server or backend.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const { chromium } = require('playwright');
const ts = require('typescript');

for (const ext of ['.tsx', '.ts']) {
  require.extensions[ext] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  }).outputText, file);
}
require.extensions['.css'] = (mod, file) => {
  mod.exports = Object.fromEntries(Array.from(fs.readFileSync(file, 'utf8').matchAll(/\.([a-zA-Z]\w*)/g), ([, key]) => [key, key]));
};

const components = path.resolve(__dirname, '../src/webnext/features/pipeline/components');
const { PipelineOverview } = require(components + '/PipelineOverview.tsx');
const { PipelineRegisterSearch } = require(components + '/PipelineRegisterSearch.tsx');
const css = fs.readFileSync(components + '/PipelineRegister.module.css', 'utf8');
const kpis = { pipelineValue: 6784123.12, collected: 2968590.57, outstanding: 3815532.55, fullyPaid: 32, siteVisits: 184, highPriority: 13, allocationReady: 11 };
const fixture = renderToStaticMarkup(React.createElement('main', null,
  React.createElement(PipelineOverview, { kpis, siteVisits: 184, loading: false }),
  React.createElement(PipelineRegisterSearch, { value: 'Fictional Lead', onChange() {} }),
));

(async () => {
  const pack = process.env.PALMSTEAD_CHROMIUM_MODULE ? (await import(process.env.PALMSTEAD_CHROMIUM_MODULE)).default : null;
  const browser = await chromium.launch({
    executablePath: pack ? await pack.executablePath() : process.env.PALMSTEAD_CHROMIUM_EXECUTABLE,
    args: pack ? [...pack.args, '--disable-background-networking'] : ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage();
    for (const [width, textSize, dark, reducedMotion] of [[1440, 1, false, 'reduce'], [390, 1, false, 'reduce'], [320, 2, true, 'reduce'], [1024, 2, true, 'no-preference']]) {
      await page.setViewportSize({ width, height: 940 });
      await page.emulateMedia({ reducedMotion });
      const colors = dark ? ['#111827', '#1f2937', '#f9fafb', '#d1d5db', '#415258'] : ['#f5f8f7', '#fff', '#111c19', '#475854', '#ccdad5'];
      await page.setContent(`<style>
        :root{font-size:${16 * textSize}px;--c-paper:${colors[0]};--c-card:${colors[1]};--c-text:${colors[2]};--c-muted:${colors[3]};--c-line:${colors[4]};--c-accent:#138263}
        *{box-sizing:border-box}body{font-family:system-ui;background:var(--c-paper);margin:0}main{margin:0 auto;padding:1rem;max-width:76rem}${css}</style>${fixture}`);
      assert.equal(await page.getByRole('region', { name: 'Pipeline snapshot' }).count(), 1);
      assert.equal(await page.getByText('43.8% of pipeline value').count(), 1);
      assert.equal(await page.getByRole('searchbox', { name: 'Search leads by name or contact' }).count(), 1);
      assert.equal(await page.getByRole('button', { name: 'Clear lead search' }).count(), 1);
      await page.locator('body').click({ position: { x: 1, y: 1 } });
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('type')), 'search');
      await page.keyboard.press('Tab');
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('aria-label')), 'Clear lead search');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      const dimensions = await page.locator('.amount,.note,.signal dt,.signal dd,.searchBox')
        .evaluateAll((items) => items.map((item) => [item.textContent, item.scrollWidth, item.clientWidth]));
      assert.ok(dimensions.every(([, scroll, client]) => scroll <= client), JSON.stringify(dimensions));
      assert.equal(await page.locator('.fill').evaluate((el) => getComputedStyle(el).transitionDuration), reducedMotion === 'reduce' ? '0s' : '0.18s');
      if (process.env.PIPELINE_SNAPSHOT_FIXTURE_DIR && textSize === 1) {
        await page.screenshot({ path: path.join(process.env.PIPELINE_SNAPSHOT_FIXTURE_DIR, 'palmstead-pipeline-snapshot-' + width + '.png') });
      }
      console.log(width + 'px, ' + textSize * 100 + '% text, ' + (dark ? 'dark' : 'light') + ' theme, ' + reducedMotion + ': passed');
    }
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
