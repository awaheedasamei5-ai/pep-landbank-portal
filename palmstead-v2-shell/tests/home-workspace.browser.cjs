/* The exact Home navigation component and styles; fictional panels, no network backend. */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { chromium, expect } = require("@playwright/test");
const dir=path.resolve(__dirname,"../src/app/(main)/dashboard/default/_components");
const css=fs.readFileSync(path.join(dir,"home-workspace.module.css"),"utf8");
const app=fs.readFileSync(path.join(dir,"home-workspace.tsx"),"utf8");
const read=(pkg, filename)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+"/package.json")),filename),"utf8");
const modules={
  react:read("react","cjs/react.production.js"),
  "react/jsx-runtime":read("react","cjs/react-jsx-runtime.production.js"),
  "react-dom":read("react-dom","cjs/react-dom.production.js"),
  "react-dom/client":read("react-dom","cjs/react-dom-client.production.js"),
  scheduler:read("scheduler","cjs/scheduler.production.js"),
  "lucide-react":"module.exports={Bell:()=>null,CalendarDays:()=>null,ChartNoAxesCombined:()=>null,LayoutDashboard:()=>null,UserPlus:()=>null};",
  "next/link":`const React=require("react"); module.exports={__esModule:true, default:({onNavigate,prefetch,...props})=>React.createElement("a",{...props,onClick:e=>{
    if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return; onNavigate?.({preventDefault:()=>e.preventDefault()});
  }})};`,
  "next/navigation":`const React=require("react"); const sub=cb=>{window.addEventListener("popstate",cb);window.addEventListener("test-history",cb);return()=>{window.removeEventListener("popstate",cb);window.removeEventListener("test-history",cb);};};
     exports.useSearchParams=()=>new URLSearchParams(React.useSyncExternalStore(sub,()=>location.search));`,
  "@/app/(main)/dashboard/_components/portal-route-link":'const R=require("react"); module.exports={__esModule:true,default:props=>R.createElement("a",props)};',
  "@/lib/permissions/use-navigation-access":'exports.useNavigationAccess=()=>({data:{"operations.todos.view":true,"announcements.view":false}});',
  "@/stores/auth/auth-store":'exports.useAuthStore=select=>select({profile:{name:"Fictional User",key:"fixture",role:window.fixtureManager?"manager":"agent",active:true}});',
  "./home-workspace.module.css":`module.exports={__esModule:true,default:${JSON.stringify(Object.fromEntries([...css.matchAll(/\.([a-zA-Z]\w*)/g)].map(([,key])=>[key,key])))}};`,
  "./home-accra-day":ts.transpileModule(fs.readFileSync(path.join(dir,"home-accra-day.ts"),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,
  app:ts.transpileModule(app,{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText,
};
const runtime=`const mods=${JSON.stringify(modules)}, memo={};function req(name){if(memo[name])return memo[name].exports;const m=memo[name]={exports:{}};new Function("module","exports","require","process",mods[name])(m,m.exports,req,{env:{NODE_ENV:"production"}});return m.exports;}
  const old=history.pushState.bind(history);history.pushState=(...args)=>{old(...args);window.dispatchEvent(new Event("test-history"));};
  const {createElement:el}=req("react");const {HomeWorkspace}=req("app");req("react-dom/client").createRoot(document.getElementById("root")).render(el(HomeWorkspace,{
    overview:el("h1",null,"Operations Tracker fixture"),
    sales:el("h1",null,"Company sales fixture")
  }));`;
(async()=>{ for(const [width,scale,manager] of [[320,2,false],[390,1,true],[1440,1,true]]) {
  const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--no-zygote","--single-process"]});
  try{
    const page=await browser.newPage({viewport:{width,height:930},reducedMotion:"reduce",serviceWorkers:"block",timezoneId:manager?"Africa/Accra":"America/New_York"});
    await page.clock.install({time:new Date("2026-12-06T23:59:50Z")});
    await page.route("**/*",route=>route.request().url().startsWith("http://home.example.invalid/") ? route.fulfill({
      contentType:"text/html",
      body:`<style>:root{font-size:${16*scale}px;--border:#ddd;--foreground:#111;--muted-foreground:#555;--ring:green;--primary:green;--muted:#eee}*{box-sizing:border-box}body{margin:0;padding:10px;font-family:system-ui}${css}</style><div id="root"></div><script>window.fixtureManager=${manager};${runtime.replace(/<\/script/gi,"<\\/script")}</script>`
    }) : route.abort());
    await page.goto("http://home.example.invalid/dashboard/default");
    await expect(page.locator("time")).toHaveAttribute("datetime","2026-12-06");
    await page.clock.fastForward(15_000);
    await expect(page.locator("time")).toHaveAttribute("datetime","2026-12-07");
    await page.clock.setSystemTime(new Date("2026-12-08T08:00:00Z"));
    await page.evaluate(()=>window.dispatchEvent(new Event("pageshow")));
    await expect(page.locator("time")).toHaveAttribute("datetime","2026-12-08");
    const nav=page.getByRole("navigation",{name:"Home views"});
    const sales=nav.getByRole("link",{name:"Sales"});
    await expect(page.getByRole("heading",{name:"Home",exact:true})).toBeVisible();
    await expect(page.getByRole("link",{name:"Open schedule",exact:true})).toHaveAttribute("href","/dashboard/operations?view=schedule");
    await expect(page.getByRole("link",{name:"Invite Team",exact:true})).toHaveCount(manager?1:0);
    await expect(page.getByRole("link",{name:"Company announcements",exact:true})).toHaveCount(manager?1:0);
    if(manager)await expect(page.getByRole("link",{name:"Invite Team",exact:true})).toHaveAttribute("href","/dashboard/settings/team#invite-staff");

    await expect(page.getByRole("heading",{name:"Operations Tracker fixture"})).toBeVisible();
    await sales.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("heading",{name:"Company sales fixture"})).toBeVisible();
    await expect(sales).toHaveAttribute("aria-current","page");
    assert.equal(new URL(page.url()).searchParams.get("view"),"sales");
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await sales.evaluate(el=>getComputedStyle(el).transitionDuration),"0s");
    assert.ok((await sales.boundingBox()).height>=44);
    await page.reload();
    await expect(page.getByRole("heading",{name:"Company sales fixture"})).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("heading",{name:"Operations Tracker fixture"})).toBeVisible();
    console.log(`${width}px at ${scale*100}%: keyboard, deep link, Back, focus size and reduced motion passed`);
  }finally{await browser.close();}
}})().catch(error=>{console.error(error);process.exitCode=1;});
