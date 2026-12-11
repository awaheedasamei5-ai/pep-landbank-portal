/* Client-render the exact chart so hover, touch and keyboard exercise its real React state. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { chromium, expect } = require("@playwright/test");
const dir = path.resolve(__dirname,"../src/app/(main)/dashboard/default/_components");
const css = fs.readFileSync(path.join(dir,"home-collections-chart.module.css"),"utf8");
const workspaceCss = fs.readFileSync(path.join(dir,"home-workspace.module.css"),"utf8");
const read = (pkg,file) => fs.readFileSync(path.join(path.dirname(require.resolve(pkg+"/package.json")),file),"utf8");
const transpile = (file) => ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
const rows = ["07","08","09","10","11","12"].map((m,i)=>({month:"2026-"+m,collected:[90,100,-50,110,140,200][i]}));
const modules = {
  react:read("react","cjs/react.production.js"),
  "react/jsx-runtime":read("react","cjs/react-jsx-runtime.production.js"),
  "react-dom":read("react-dom","cjs/react-dom.production.js"),
  "react-dom/client":read("react-dom","cjs/react-dom-client.production.js"),
  scheduler:read("scheduler","cjs/scheduler.production.js"),
  "@/lib/palmstead/format":transpile(path.resolve(dir,"../../../../../lib/palmstead/format.ts")),
  "@/lib/palmstead/home-reporting-period":transpile(path.resolve(dir,"../../../../../lib/palmstead/home-reporting-period.ts")),
  "@/lib/palmstead/use-manager-overview":`exports.useOverviewCollections=()=>({period:"2026-12",data:${JSON.stringify(rows)}});`,
  "./home-collections-chart.module.css":`module.exports={__esModule:true,default:${JSON.stringify(Object.fromEntries([...css.matchAll(/\.([a-zA-Z]\w*)/g)].map(([,k])=>[k,k])))}};`,
  "./home-currency":transpile(path.join(dir,"home-currency.ts")),
  app:transpile(path.join(dir,"performance-overview.tsx")),
};
const runtime=`const m=${JSON.stringify(modules)}, cache={};function use(name){if(cache[name])return cache[name].exports;const result=cache[name]={exports:{}};new Function("module","exports","require","process",m[name])(result,result.exports,use,{env:{NODE_ENV:"production"}});return result.exports;}const React=use("react");use("react-dom/client").createRoot(document.querySelector("main")).render(React.createElement(use("app").PerformanceOverview));`;
(async()=>{
  for (const touch of [false,true]) {
    const b=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--no-zygote","--single-process"]});
    try {
      const p=await b.newPage({viewport:{width:touch?390:1280,height:900},hasTouch:touch,reducedMotion:"reduce",offline:true});
      await p.setContent(`<style>:root{--card:white;--border:#ddd;--foreground:#111;--muted-foreground:#444;--ring:#007;--destructive:#b22}body{padding:12px;margin:0;font-family:system-ui}h2,h3,p{margin:0}${workspaceCss}${css}</style><main></main><script>${runtime.replace(/<\/script/gi,"<\\/script")}</script>`);
      const get=(name)=>p.getByRole("button",{name:new RegExp(name+" 2026:")});
      await expect(get("December")).toHaveAttribute("aria-pressed","true");
      if(touch) await get("September").tap();
      else {await get("September").focus();await p.keyboard.press("Enter");}
      await expect(get("September")).toHaveAttribute("aria-pressed","true");
      await expect(p.locator(".readout")).toContainText("September 2026");
      await expect(p.locator(".amount")).toContainText("200");
      if(!touch){
        await get("October").hover();
        await expect(p.locator(".readout")).toContainText("October 2026");
        await p.mouse.move(0,0);
        await expect(p.locator(".readout")).toContainText("September 2026");
      }
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),touch?390:1280);
      console.log(touch?"Phone tap":"Keyboard and mouse","keep the current-month amount separate from the selected bar.");
    }finally{await b.close()}
  }
})().catch(e=>{console.error(e);process.exitCode=1});
