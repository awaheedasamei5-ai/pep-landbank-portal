/* Exact register, filters and map activation; fictional records and offline map adapter. */
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path"), ts=require("typescript");
const {chromium,expect}=require("@playwright/test");
const root=path.resolve(__dirname,"../src/app/(main)/dashboard/default/_components");
const src=fs.readFileSync(path.join(root,"banner-overview.tsx"),"utf8");
const css=fs.readFileSync(path.join(root,"home-banner-footprint.module.css"),"utf8");
const tracker=path.resolve(root,"../../../../../webnext/features/banners");
const compile=(file)=>ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
const toolCss=fs.readFileSync(path.join(tracker,"components/BannerMapTools.module.css"),"utf8");
const toolModule=Object.fromEntries([...toolCss.matchAll(/\.([a-zA-Z]\w*)/g)].map(([,k])=>[k,k]));
const read=(pkg, name)=>fs.readFileSync(path.join(path.dirname(require.resolve(pkg+"/package.json")),name),"utf8");
const modules={
  react:read("react","cjs/react.production.js"),
  "react/jsx-runtime":read("react","cjs/react-jsx-runtime.production.js"),
  "react-dom":read("react-dom","cjs/react-dom.production.js"),
  "react-dom/client":read("react-dom","cjs/react-dom-client.production.js"),
  scheduler:read("scheduler","cjs/scheduler.production.js"),
  "lucide-react":`const R=require("react");const icon=(dots)=>(props)=>R.createElement("svg",{width:props.size,height:props.size,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:1.8,"aria-hidden":true},R.createElement("path",{d:dots}));exports.ArrowUpRight=icon("M7 17 17 7M7 7h10v10");exports.Crosshair=icon("M12 2v5m0 10v5M2 12h5m10 0h5 M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8");exports.LocateFixed=exports.Crosshair;exports.Plus=icon("M12 5v14M5 12h14");exports.Minus=icon("M5 12h14");exports.Layers2=icon("m2 10 10-6 10 6-10 6-10-6zm2 5 8 5 8-5");exports.MapPinned=icon("M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z M12 8a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z");`,
  "@/webnext/features/banners/components/BannerMapTools":compile(path.join(tracker,"components/BannerMapTools.tsx")),
  "@/webnext/features/banners/lib/bannerMapView":compile(path.join(tracker,"lib/bannerMapView.ts")),
  "./BannerMapTools.module.css":`exports.default=${JSON.stringify(toolModule)};`,
  "next/navigation":"const router={push:(href)=>window.openedMarker=href}; exports.useRouter=()=>router;",
  "@/lib/palmstead/route-feedback":"exports.announceDashboardNavigation=()=>{};",
  "@/app/(main)/dashboard/_components/portal-route-link":'const R=require("react");module.exports={__esModule:true,default:p=>R.createElement("a",p)};',
  "@/components/ui/button":'const R=require("react");exports.Button=R.forwardRef(({variant,size,...p},ref)=>R.createElement("button",{...p,ref}));',
  "./use-home-banner-footprint":`exports.useHomeBannerFootprint=()=>new URLSearchParams(location.search).has("failed")?({isError:true}):({data:[
    {id:"b-east-1",name:"East sign",area:"East",status:"placed",lat:5.7837,lng:0.0871},
    {id:"b-east-2",name:"East corner banner with no position",area:"East",status:"needs_maintenance",lat:null,lng:null},
    {id:"b-west-1",name:"West scout",area:"West",status:"location_only",lat:5.763,lng:0.075},
    {id:"b-west-2",name:"West square",area:"West",status:"placed",lat:5.769,lng:0.084},
    {id:"b-west-3",name:"West junction",area:"West",status:"placed",lat:5.789,lng:0.078},
    {id:"b-west-4",name:"West market",area:"West",status:"being_replaced",lat:5.801,lng:0.101},
    {id:"b-west-5",name:"West bypass",area:"West",status:"location_only",lat:5.791,lng:0.113},
  ]});`,
  "@/webnext/features/banners/lib/bannerLogic":`
    exports.validBannerCoordinates=(a,b)=>Number.isFinite(a)&&Number.isFinite(b);
    exports.BANNER_STATUS={placed:{color:"green",label:"Perfect condition"},needs_maintenance:{color:"purple",label:"Needs maintenance"},location_only:{color:"blue",label:"Scouted location"}};
    exports.ensureLeafletLoaded=async()=>{window.mapLoads++;if(window.mapLoads===1)await new Promise(resolve=>window.finishLeaflet=resolve);};`,
  "./home-banner-footprint.module.css":`module.exports={__esModule:true,default:${JSON.stringify(Object.fromEntries([...css.matchAll(/\.([a-zA-Z]\w*)/g)].map(([,k])=>[k,k])))}};`,
  app:ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText,
};
const runtime=`const mods=${JSON.stringify(modules)}, memo={};function req(name){if(memo[name])return memo[name].exports;const m=memo[name]={exports:{}};new Function("module","exports","require","process",mods[name])(m,m.exports,req,{env:{NODE_ENV:"production"}});return m.exports;}
window.mapLoads=0;
window.mapEvents=[];
window.tileCount=0;
window.L=window.L||{
  map:()=>({setView(...args){window.mapEvents.push(["locate",...args]);return this;},fitBounds(){window.mapEvents.push(["fit"]);},zoomIn(){window.mapEvents.push(["zoom-in"]);},zoomOut(){window.mapEvents.push(["zoom-out"]);},remove(){window.firstMarker=null;}}),
  tileLayer:()=>{window.tileCount++;return {on(name,handler){if(name==="tileerror")this.fail=handler;},addTo(){this.fail?.();}}},
  circleMarker:()=>({addTo(){return this;},on(name,handler){if(name==="click"&&!window.firstMarker)window.firstMarker=handler;return this;},remove(){}}),latLngBounds:()=>[],
};
req("react-dom/client").createRoot(document.getElementById("root")).render(req("react").createElement(req("app").BannerOverview));`;
(async()=>{for(const [width,scale] of [[320,2],[390,1],[1440,1]]){
  const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--no-zygote","--single-process"]});
  try{
    const ctx=await browser.newContext({viewport:{width,height:940},serviceWorkers:"block",reducedMotion:"reduce"});
    const p=await ctx.newPage();
    const html=`<meta name="viewport" content="width=device-width, initial-scale=1"><style>:root{font-size:${16*scale}px;--border:#ddd;--foreground:#111;--muted-foreground:#555;--ring:#1559c4;--primary:#1559c4;--muted:#eee;--card:#fff}*{box-sizing:border-box}body{margin:0;padding:12px;background:#f6f8fa;font-family:Inter,Arial,sans-serif;color:#15181f}#root{max-width:1060px;margin:auto}h2,h3{margin:0}a{text-decoration:none;color:inherit}button{font:inherit;background:white;border:1px solid #ddd;border-radius:.38rem;padding:.35rem .6rem}.sr-only{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}p,dl,dd,fieldset,legend,ul{margin:0;padding:0} ul{list-style:none}${css.replaceAll(":global(.leaflet-tile-pane)",".leaflet-tile-pane")}${toolCss}</style><div id="root"></div><script>${runtime.replace(/<\/script/gi,"<\\/script")}</script>`;
    await ctx.route("**/*",route=>route.request().url().startsWith("http://footprint.example.invalid/")?route.fulfill({contentType:"text/html; charset=utf-8",body:html}):route.abort());
    await p.goto("http://footprint.example.invalid/");
    await expect(p.getByRole("heading",{name:"Banner Footprint"})).toBeVisible();
    assert.equal(await p.evaluate(()=>window.mapLoads),0);
    await expect(p.getByText("Showing 3 of 7")).toBeVisible();
    if (process.env.PALMSTEAD_BANNER_CAPTURE_DIR && width !== 320) {
      await p.locator("#root").screenshot({path:path.join(process.env.PALMSTEAD_BANNER_CAPTURE_DIR,
        width === 390 ? "Palmstead Home - Banner phone.png" : "Palmstead Home - Banner desktop.png")});
    }
    await p.getByRole("button",{name:"Show more",exact:true}).click();
    await expect(p.getByText("Showing 6 of 7")).toBeVisible();
    await expect(p.getByRole("link",{name:"Open full register"})).toHaveAttribute("href","/dashboard/banners?tab=list");
    await p.getByRole("button",{name:"Show fewer",exact:true}).click();
    await p.getByRole("searchbox",{name:"Search banners"}).fill("corner");
    await expect(p.getByRole("link",{name:/East corner banner/})).toBeVisible();
    await expect(p.getByRole("link",{name:/West scout/})).toHaveCount(0);
    await p.getByRole("searchbox",{name:"Search banners"}).clear();
    await p.getByRole("combobox",{name:"Area",exact:true}).selectOption("East");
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
    await p.getByRole("combobox",{name:"Find a pin"}).selectOption("b-west-2");
    await p.getByRole("combobox",{name:"Find a pin"}).selectOption("b-west-1");
    await expect(p.getByRole("complementary",{name:"Selected banner"}).getByRole("link",{name:"Open banner"})).toHaveAttribute("href","/dashboard/banners/b-west-1");
    assert.equal(await p.evaluate(()=>window.mapEvents.length),0);
    await p.evaluate(()=>window.finishLeaflet());
    await expect.poll(()=>p.evaluate(()=>window.mapEvents.at(-1))).toEqual(["locate",[5.763,.075],15,{animate:false}]);
    await p.evaluate(()=>window.firstMarker?.());
    await expect(p.getByRole("complementary",{name:"Selected banner"}).getByRole("link",{name:"Open banner"})).toHaveAttribute("href","/dashboard/banners/b-east-1");
    await p.getByRole("button",{name:"Fit all visible pins"}).click();
    await p.getByRole("button",{name:"Zoom in"}).click();
    await p.getByRole("button",{name:"Zoom out"}).click();
    await expect.poll(()=>p.evaluate(()=>window.mapEvents.slice(-3).map(e=>e[0]))).toEqual(["fit","zoom-in","zoom-out"]);
    await p.getByRole("button",{name:"Switch to Street view"}).click();
    await expect(p.locator(".mapFrame")).toHaveAttribute("data-appearance","street");
    await p.getByRole("combobox",{name:"Find a pin"}).selectOption("b-west-1");
    await expect(p.getByRole("complementary",{name:"Selected banner"}).getByRole("link",{name:"Open banner"})).toHaveAttribute("href","/dashboard/banners/b-west-1");
    await p.getByRole("button",{name:"Zoom in"}).click();
    const viewport = await p.evaluate(()=>JSON.stringify(window.mapEvents));
    await p.getByRole("searchbox",{name:"Search banners"}).fill("no result");
    await expect(p.getByText("No saved locations match these filters.")).toBeVisible();
    await p.getByRole("searchbox",{name:"Search banners"}).clear();
    await p.getByRole("combobox",{name:"Area",exact:true}).selectOption("West");
    assert.equal(await p.evaluate(()=>window.tileCount),1);
    assert.equal(await p.evaluate(()=>JSON.stringify(window.mapEvents)),viewport);
    await p.getByRole("button",{name:"Fit all visible pins"}).click();
    await expect.poll(()=>p.evaluate(()=>window.mapEvents.at(-1)[0])).toBe("fit");
    await p.getByRole("button",{name:"Retry map"}).click();
    await expect.poll(()=>p.evaluate(()=>window.mapLoads)).toBe(2);
    await expect(p.getByRole("alert")).toContainText("Some map tiles did not load");
    await expect(p.getByRole("link",{name:/West scout/})).toBeVisible();
    await p.getByRole("button",{name:"Close map"}).click();
    await expect(p.getByRole("button",{name:"Show map"})).toBeVisible();
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.equal(await attention.evaluate(el=>getComputedStyle(el).transitionDuration),"0s");
    await expect(p.getByRole("button",{name:"Show map"})).toBeFocused();
    await p.goto("http://footprint.example.invalid/?failed=1");
    await expect(p.getByRole("status")).toContainText("Could not load Banner Footprint");
    assert.deepEqual(await p.locator("dd").allTextContents(),["—","—","—","—"]);
    await expect(p.getByRole("link",{name:/Open coverage map/})).toHaveAttribute("href","/dashboard/banners?tab=map");
    console.log(`${width}px at ${scale*100}%: deferred map, real links, filters, missing pin and no overflow passed`);
  }finally{await browser.close();}
}})().catch(error=>{console.error(error);process.exitCode=1;});
