/* Exact register, filters and map activation; fictional records and offline map adapter. */
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path"), ts=require("typescript");
const {chromium,expect}=require("@playwright/test");
const root=path.resolve(__dirname,"../src/app/(main)/dashboard/default/_components");
const src=fs.readFileSync(path.join(root,"banner-overview.tsx"),"utf8");
const css=fs.readFileSync(path.join(root,"home-banner-footprint.module.css"),"utf8");
const read=(pkg, name)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+"/package.json")),name),"utf8");
const modules={
  react:read("react","cjs/react.production.js"),
  "react/jsx-runtime":read("react","cjs/react-jsx-runtime.production.js"),
  "react-dom":read("react-dom","cjs/react-dom.production.js"),
  "react-dom/client":read("react-dom","cjs/react-dom-client.production.js"),
  scheduler:read("scheduler","cjs/scheduler.production.js"),
  "lucide-react":"module.exports={ArrowUpRight:()=>null,Flag:()=>null,ListFilter:()=>null,MapPinned:()=>null};",
  "next/navigation":"const router={push:()=>{}}; exports.useRouter=()=>router;",
  "@/lib/palmstead/route-feedback":"exports.announceDashboardNavigation=()=>{};",
  "@/app/(main)/dashboard/_components/portal-route-link":'const R=require("react");module.exports={__esModule:true,default:p=>R.createElement("a",p)};',
  "@/components/ui/button":'const R=require("react");exports.Button=R.forwardRef(({variant,size,...p},ref)=>R.createElement("button",{...p,ref}));',
  "./use-home-banner-footprint":`exports.useHomeBannerFootprint=()=>new URLSearchParams(location.search).has("failed")?({isError:true}):({data:[
    {id:"b-east-1",name:"East sign",area:"East",status:"placed",lat:5,lng:-1},
    {id:"b-east-2",name:"East corner banner with no position",area:"East",status:"needs_maintenance",lat:null,lng:null},
    {id:"b-west-1",name:"West scout",area:"West",status:"location_only",lat:6,lng:-2},
  ]});`,
  "@/webnext/features/banners/lib/bannerLogic":`
    exports.validBannerCoordinates=(a,b)=>Number.isFinite(a)&&Number.isFinite(b);
    exports.BANNER_STATUS={placed:{color:"green",label:"Perfect condition"},needs_maintenance:{color:"purple",label:"Needs maintenance"},location_only:{color:"blue",label:"Scouted location"}};
    exports.ensureLeafletLoaded=async()=>{window.mapLoads++;};`,
  "./home-banner-footprint.module.css":`module.exports={__esModule:true,default:${JSON.stringify(Object.fromEntries([...css.matchAll(/\.([a-zA-Z]\w*)/g)].map(([,k])=>[k,k])))}};`,
  app:ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText,
};
const runtime=`const mods=${JSON.stringify(modules)}, memo={};function req(name){if(memo[name])return memo[name].exports;const m=memo[name]={exports:{}};new Function("module","exports","require","process",mods[name])(m,m.exports,req,{env:{NODE_ENV:"production"}});return m.exports;}
window.mapLoads=0;
window.L={
  map:()=>({setView(){return this;},fitBounds(){},remove(){}}),
  tileLayer:()=>({on(name,handler){if(name==="tileerror")this.fail=handler;},addTo(){this.fail?.();}}),
  circleMarker:()=>({addTo(){return this;},on(){}}),latLngBounds:()=>[],
};
req("react-dom/client").createRoot(document.getElementById("root")).render(req("react").createElement(req("app").BannerOverview));`;
(async()=>{for(const [width,scale] of [[320,2],[390,1],[1440,1]]){
  const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--no-zygote","--single-process"]});
  try{
    const ctx=await browser.newContext({viewport:{width,height:940},serviceWorkers:"block",reducedMotion:"reduce"});
    const p=await ctx.newPage();
    const html=`<style>:root{font-size:${16*scale}px;--border:#ddd;--foreground:#111;--muted-foreground:#555;--ring:green;--primary:green;--muted:#eee;--card:#fff}*{box-sizing:border-box}body{margin:0;padding:8px;font-family:system-ui}p,dl,dd,fieldset,legend,ul{margin:0;padding:0} ul{list-style:none}${css}</style><div id="root"></div><script>${runtime.replace(/<\/script/gi,"<\\/script")}</script>`;
    await ctx.route("**/*",route=>route.request().url().startsWith("http://footprint.example.invalid/")?route.fulfill({contentType:"text/html; charset=utf-8",body:html}):route.abort());
    await p.goto("http://footprint.example.invalid/");
    await expect(p.getByRole("heading",{name:"Banner Footprint"})).toBeVisible();
    assert.equal(await p.evaluate(()=>window.mapLoads),0);
    await p.getByRole("combobox").selectOption("East");
    await expect(p.getByRole("link",{name:/West scout/})).toHaveCount(0);
    const attention=p.getByRole("button",{name:"Needs attention"});
    await attention.focus();
    await p.keyboard.press("Enter");
    await expect(attention).toHaveAttribute("aria-pressed","true");
    await expect(p.getByRole("link",{name:/East corner banner/})).toHaveAttribute("href","/dashboard/banners/b-east-2");
    await expect(p.getByText(/No recorded position/)).toBeVisible();
    await expect(p.getByRole("button",{name:"Show map"})).toBeDisabled();
    await p.reload();
    await expect(attention).toHaveAttribute("aria-pressed","true");
    assert.equal(await p.evaluate(()=>window.mapLoads),0);
    await p.getByRole("button",{name:"All",exact:true}).click();
    await p.getByRole("button",{name:"Show map"}).click();
    await expect.poll(()=>p.evaluate(()=>window.mapLoads)).toBe(1);
    await expect(p.getByRole("alert")).toContainText("Some map tiles did not load");
    await expect(p.getByRole("link",{name:/East sign/})).toBeVisible();
    await p.getByRole("button",{name:"Close map"}).click();
    await expect(p.getByRole("button",{name:"Show map"})).toBeVisible();
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await attention.evaluate(el=>getComputedStyle(el).transitionDuration),"0s");
    await expect(p.getByRole("button",{name:"Show map"})).toBeFocused();
    await p.goto("http://footprint.example.invalid/?failed=1");
    await expect(p.getByRole("status")).toContainText("Could not load Banner Footprint");
    assert.deepEqual(await p.locator("dd").allTextContents(),["—","—","—","—"]);
    await expect(p.getByRole("link",{name:/Open Banner Tracker/})).toBeVisible();
    console.log(`${width}px at ${scale*100}%: deferred map, real links, filters, missing pin and no overflow passed`);
  }finally{await browser.close();}
}})().catch(error=>{console.error(error);process.exitCode=1;});
