/* Exact Tracker map panel, with synthetic positions and a local Leaflet adapter. */
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { chromium, expect } = require("@playwright/test");
const dir = path.resolve(__dirname, "../src/webnext/features/banners");
const css = (f) => fs.readFileSync(path.join(dir,"components",f),"utf8");
const styles = ["BannerMapPanel.module.css","BannerMapTools.module.css"].map(css);
const modCss = (raw) => `exports.default=${JSON.stringify(Object.fromEntries([...raw.matchAll(/\.([a-zA-Z]\w*)/g)].map(([,k])=>[k,k])))}`;
const tsModule = (f) => ts.transpileModule(fs.readFileSync(path.join(dir,f),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
const read = (pkg,f) => fs.readFileSync(path.join(path.dirname(require.resolve(pkg+"/package.json")),f),"utf8");
const modules = {
  react:read("react","cjs/react.production.js"),
  "react/jsx-runtime":read("react","cjs/react-jsx-runtime.production.js"),
  "react-dom":read("react-dom","cjs/react-dom.production.js"),
  "react-dom/client":read("react-dom","cjs/react-dom-client.production.js"),
  scheduler:read("scheduler","cjs/scheduler.production.js"),
  "lucide-react":`module.exports=new Proxy({}, {get:()=>()=>null})`,
  "../lib/bannerLogic":tsModule("lib/bannerLogic.ts"),
  "../lib/bannerMapView":tsModule("lib/bannerMapView.ts"),
  "../lib/bannerStopPlanner":tsModule("lib/bannerStopPlanner.ts"),
  "./BannerMapTools":tsModule("components/BannerMapTools.tsx"),
  "./BannerMapPanel.module.css":modCss(styles[0]),
  "./BannerMapTools.module.css":modCss(styles[1]),
  app:tsModule("components/BannerMapPanel.tsx"),
  tracker:tsModule("screens/BannerTrackingScreen.tsx"),
  "./BannerTrackingScreen.module.css":"exports.default={}",
  "../components/BannerMapPanel":'module.exports=require("app")',
  "../components/BannerCharts":'exports.DonutRing=exports.LineChart=()=>null',
  "../components/BannerAddModal":'exports.BannerAddModal=()=>null',
  "../hooks/useBanners":'exports.useBanners=()=>({data:[]}); exports.useLeadBannerCounts=()=>({data:{}})',
  "../hooks/useBannerReportPdf":'exports.useDownloadBannerReportPdf=()=>({})',
  "react-router":`exports.useNavigate=()=>()=>{};exports.useSearchParams=()=>{const R=require("react");const [location,setLocation]=R.useState(window.location.search);R.useEffect(()=>{const pop=()=>setLocation(window.location.search);addEventListener("popstate",pop);return()=>removeEventListener("popstate",pop);},[]);return [new URLSearchParams(location),(p)=>{const value=p.size?"?"+p:"";history.pushState(null,"",window.location.pathname+value);setLocation(value);}];};`,
};
const runtime=`
const m=${JSON.stringify(modules)}, cache={};function use(name){
  if(name==="./bannerLogic")name="../lib/bannerLogic";
  if(cache[name])return cache[name].exports;
  const item=cache[name]={exports:{}};new Function("module","exports","require","process",m[name])(item,item.exports,use,{env:{NODE_ENV:"production"}});return item.exports;
}
window.actions=[];
window.tiles=0;
window.L={
  map:()=>({setView(...a){window.actions.push(["center",...a]);return this;},fitBounds(){window.actions.push(["fit"]);},zoomIn(){window.actions.push(["zoom-in"]);},zoomOut(){window.actions.push(["zoom-out"]);},remove(){},removeLayer(){}}),
  tileLayer:()=>{window.tiles++;return {on(){return this;},addTo(){}}},
  circleMarker:()=>({addTo(){return this;},on(){return this;},bindPopup(){},setStyle(){},remove(){}}),
  polyline:()=>({addTo(){return this;}}),latLngBounds:()=>[],
};
const banners=[
  {id:"a",name:"North poster",area:"North",status:"placed",lat:5.7,lng:.02},
  {id:"b",name:"South bulletin",area:"South",status:"needs_maintenance",lat:5.6,lng:.04},
  {id:"c",name:"No-location poster",area:"North",status:"location_only",lat:null,lng:null},
];
if(!window.fixtureTracker)use("../lib/bannerLogic").ensureLeafletLoaded=()=>new Promise(resolve=>window.finishLeaflet=resolve);
const R=use("react");use("react-dom/client").createRoot(document.querySelector("main")).render(
  window.fixtureTracker ? R.createElement(use("tracker").BannerTrackingScreen) : R.createElement(use("app").BannerMapPanel,{banners}));
`;
(async()=>{
  const b=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--no-zygote","--single-process"]});
  try {
    const p=await b.newPage({viewport:{width:390,height:900},offline:true,reducedMotion:"reduce"});
    await p.setContent(`<style>*{box-sizing:border-box}body{margin:0}${styles.join("\n").replaceAll(":global(.leaflet-tile-pane)",".leaflet-tile-pane")}</style><main></main><script>${runtime.replace(/<\/script/gi,"<\\/script")}</script>`);
    await expect(p.getByRole("heading",{name:"Coverage map"})).toBeVisible();
    await p.getByRole("combobox",{name:"Add a banner stop"}).selectOption("a");
    await p.getByRole("combobox",{name:"Area",exact:true}).selectOption("South");
    await expect(p.getByRole("region",{name:"Selected banner stops"}).getByText("North poster")).toBeVisible();
    await p.getByRole("combobox",{name:"Find a pin"}).selectOption("b");
    await expect(p.getByRole("link",{name:"Open banner record"})).toHaveAttribute("href","/dashboard/banners/b");
    await expect.poll(()=>p.evaluate(()=>typeof window.finishLeaflet)).toBe("function");
    await expect.poll(()=>p.evaluate(()=>window.actions.length)).toBe(0);
    await p.evaluate(()=>window.finishLeaflet());
    await expect.poll(()=>p.evaluate(()=>window.actions.at(-1))).toEqual(["center",[5.6,.04],15,{animate:false}]);
    await p.getByRole("button",{name:"Locate South bulletin"}).click();
    await expect.poll(()=>p.evaluate(()=>window.actions.at(-1))).toEqual(["center",[5.6,.04],15,{animate:false}]);
    await p.getByRole("button",{name:"Switch to Street view"}).click();
    await expect(p.locator(".mapFrame")).toHaveAttribute("data-appearance","street");
    const previousViewport=await p.evaluate(()=>JSON.stringify(window.actions));
    await p.getByRole("combobox",{name:"Colour by"}).selectOption("Area");
    await p.getByRole("combobox",{name:"Status filter"}).selectOption("placed");
    await expect(p.getByText("No saved locations match these filters.")).toBeVisible();
    await expect(p.getByRole("region",{name:"Selected banner stops"}).getByText("North poster")).toBeVisible();
    await expect(p.getByRole("link",{name:"Open banner record"})).toHaveCount(0);
    await p.getByRole("combobox",{name:"Status filter"}).selectOption("");
    await p.getByRole("combobox",{name:"Area",exact:true}).selectOption("All areas");
    await expect(p.getByRole("button",{name:"Fit all visible pins"})).toBeEnabled();
    await expect.poll(()=>p.evaluate(()=>window.tiles)).toBe(1);
    await expect.poll(()=>p.evaluate(()=>JSON.stringify(window.actions))).toBe(previousViewport);
    await p.getByRole("button",{name:"Fit all visible pins"}).click();
    await expect.poll(()=>p.evaluate(()=>window.actions.at(-1)[0])).toBe("fit");
    await p.route("http://banners.fixture.invalid/**",route=>route.fulfill({
      contentType:"text/html; charset=utf-8",body:`<main></main><script>window.fixtureTracker=true;${runtime.replace(/<\/script/gi,"<\\/script")}</script>`,
    }));
    await p.goto("http://banners.fixture.invalid/dashboard/banners?tab=list");
    await expect(p.getByRole("button",{name:"Banners",exact:true})).toHaveAttribute("aria-current","page");
    await p.getByRole("button",{name:"Map & Routes",exact:true}).click();
    await expect(p).toHaveURL(/tab=map$/);
    await expect(p.getByRole("heading",{name:"Coverage map"})).toBeVisible();
    await p.goBack();
    await expect(p.getByRole("button",{name:"Banners",exact:true})).toHaveAttribute("aria-current","page");
    console.log("Tracker map switches, exact pins, filtered empty state, route stops and tab links passed.");
  } finally {await b.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
