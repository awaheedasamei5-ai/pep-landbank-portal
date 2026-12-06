/* Client-render the register, drill-down filter logic, and client wrapper with an offline, role-scoped fixture. */
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { chromium, expect } = require("@playwright/test");

const source = path.resolve(__dirname, "../src");
const pipeline = path.join(source, "webnext/features/pipeline");
const screen = path.join(pipeline, "screens");
const css = fs.readFileSync(path.join(screen, "PipelineListScreen.module.css"), "utf8");
const transpile = (file) => ts.transpileModule(fs.readFileSync(file, "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS },
}).outputText;
const read = (pkg, file) => fs.readFileSync(path.join(path.dirname(require.resolve(pkg + "/package.json")), file), "utf8");
const modules = {
  react: read("react", "cjs/react.production.js"),
  "react/jsx-runtime": read("react", "cjs/react-jsx-runtime.production.js"),
  "react-dom": read("react-dom", "cjs/react-dom.production.js"),
  "react-dom/client": read("react-dom", "cjs/react-dom-client.production.js"),
  scheduler: read("scheduler", "cjs/scheduler.production.js"),
  "@/lib/palmstead/home-drilldown": transpile(path.join(source, "lib/palmstead/home-drilldown.ts")),
  "../lib/pipelineListLogic": transpile(path.join(pipeline, "lib/pipelineListLogic.ts")),
  "../hooks/useClientRegisterNavigation": transpile(path.join(pipeline, "hooks/useClientRegisterNavigation.ts")),
  "./PipelineListScreen.module.css": `exports.default=${JSON.stringify(Object.fromEntries([...css.matchAll(/\.([a-zA-Z]\w*)/g)].map(([, key]) => [key, key])))};`,
  app: transpile(path.join(screen, "PipelineListScreen.tsx")),
  client: transpile(path.join(screen, "PipelineClientScreen.tsx")),
};
const rt = `
const modules = ${JSON.stringify(modules)}, cache = {};
function use(name) {
  if (cache[name]) return cache[name].exports;
  if (!(name in modules)) return mocks[name] || new Proxy({}, {get: () => empty});
  const module = cache[name] = {exports:{}};
  new Function("module","exports","require","process",modules[name])(module,module.exports,use,{env:{NODE_ENV:"production"}});
  return module.exports;
}
const R = use("react"), h = R.createElement, empty = () => null, mocks = {};
const base = "/dashboard/pipeline";
const manager = window.fixtureManager;
let setLocation;
const navigate = (to, {replace} = {}) => {
  history[replace ? "replaceState" : "pushState"](null,"",to);
  setLocation(location.pathname + location.search);
};
const search = () => [new URLSearchParams(location.search), (p) => navigate(location.pathname+(p.size ? "?"+p : ""),{replace:true})];
const all = [
  ["a","Fictional A","3",100,100,"me"],
  ["b","Fictional B","4",100,40,"me"],
  ["c","Fictional C","2A",150,160,"me"],
  ["d","Fictional D","1",0,0,"me"],
  ["e","Fictional E","3",100,100,"other"],
].map(([id,name,stage,grandTotal,amtPaid,agent])=>({id,name,stage,grandTotal,amtPaid,agent,contact:"",plotType:"Full",noPlots:1,date:"2026-12-06"}));
const scoped = all.filter((r)=>manager || r.agent === "me");
const detail = () => h(use("client").PipelineClientScreen);
const query = () => ({data:[], isPending:false, refetch:()=>{}});
Object.assign(mocks,{
  "react-router": {
    useNavigate:()=>navigate,useLocation:()=>({pathname:location.pathname,search:location.search}),
    useSearchParams:search,Outlet:()=>location.pathname===base ? null : detail(),
  },
  "../../../auth/useSessionStore":{useSessionStore: (pick)=>pick({profile:{role:manager?"manager":"agent",key:"me"}})},
  "../../../shared/hooks/useScopedActivity":{
    usePipelineRegister:()=>({data:scoped,isLoading:false,isError:false,refetch:()=>{}}),
    useScopedActivity:query,useScopedVisits:query,useScopedPayments:query,
  },
  "../../../shared/lib/scopedEngagementRead":{summarizeRegisterBalances:()=>({})},
  "../../smart-insights/lib/smartInsightsLogic":{getInsightLists:()=>({readyForAllocation:[]})},
  "../../../shared/lib/format":{ghs:(v)=>String(v),today:()=> "2026-12-06"},
  "./useLead":{useBeginClientOpen:()=>()=>{}},
  "../hooks/useLead":{useAssignLead:query,useUpdateLead:query,useDeleteLead:query,useDeleteFullPipeline:query},
  "../components/PipelineOverview":{PipelineOverview:({kpis})=>h("p",null,"Scope fully paid: "+kpis.fullyPaid)},
  "../components/PipelineRegisterSearch":{PipelineRegisterSearch:({children})=>h("div",null,children)},
  "../components/LeadRegisterCard":{LeadRegisterCard:({lead,onOpen})=>h("button",{onClick:onOpen},lead.name)},
  "../../memos/hooks/useMemos":{useStaffDirectory:()=>({data:[{key:"me",name:"Me",role:"agent"},{key:"other",name:"Other",role:"agent"}]})},
  "../../manager/hooks/usePipelineExcel":{useDownloadMasterPipeline:query,useDownloadAgentPipeline:query},
  "../../manager/hooks/useConfigSettings":{useConfig:query},
  "../../quotation/hooks/useQuotationPdf":{useDownloadLeadQuotationPdf:query},
  "../lib/pipelineLogic":{qtyOfType:()=>1},
  "../../../shared/ui/LeadClientScreen":{LeadClientScreen:({backHref})=>
    h("section",null,h("h2",null,"Client "+location.pathname.split("/").at(-1)),h("button",{onClick:()=>navigate(backHref,{replace:true})},"Return to register"))},
});
function Fixture() {
  const [,loc] = R.useState(location.pathname+location.search);
  setLocation=loc;
  const href = use("@/lib/palmstead/home-drilldown");
  return h(R.Fragment,null,
    ["fully-paid","outstanding","leads"].map((metric)=>h("button",{key:metric,onClick:()=>navigate(href.homeMetricHref(metric))},metric+" from Home")),
    h("button",{onClick:()=>navigate(href.pipelineGroupHref("stages","3"))},"Stage from Home"),
    h("button",{onClick:()=>navigate(href.pipelineGroupHref("team","other"))},"Assignee from Home"),
    h(use("app").PipelineListScreen));
}
use("react-dom/client").createRoot(document.querySelector("main")).render(h(Fixture));
`;

(async () => {
  for (const manager of [true,false]) {
    const browser = await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE || undefined,
      args:["--no-sandbox","--disable-dev-shm-usage","--no-zygote","--single-process"]});
    try {
      const page = await browser.newPage({offline:true, hasTouch:true, viewport:{width:390,height:900}, reducedMotion:"reduce"});
      page.on("pageerror",(err)=>console.error(err));
      await page.route("http://palmstead.fixture.invalid/**",(route) => route.fulfill({
        contentType:"text/html; charset=utf-8",
        body:`<meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}</style><main></main><script>window.fixtureManager=${manager};${rt.replace(/<\/script/gi,"<\\/script")}</script>`,
      }));
      await page.goto("http://palmstead.fixture.invalid/dashboard/pipeline");
      await expect(page.getByRole("heading",{name:manager?"Master Pipeline":"My pipeline",exact:true})).toBeVisible();
      await page.getByRole("button",{name:"fully-paid from Home",exact:true}).tap();
      await expect(page.getByText(manager?"3 matching leads · 3 paid in full":"2 matching leads · 2 paid in full",{exact:true})).toBeVisible();
      await expect(page.getByRole("button",{name:"Fictional B",exact:true})).toHaveCount(0);
      await expect(page.getByRole("button",{name:"Fictional D",exact:true})).toHaveCount(0);
      await expect(page.locator(".cardList").getByRole("button",{name:"Fictional E",exact:true})).toHaveCount(manager?1:0);
      await page.locator(".cardList").getByRole("button",{name:"Fictional A",exact:true}).tap();
      await expect(page).toHaveURL(/\/pipeline\/a\?balance=fully-paid$/);
      await expect(page.getByRole("heading",{name:"Client a",exact:true})).toBeVisible();
      await page.getByRole("button",{name:"Return to register",exact:true}).tap();
      await expect(page).toHaveURL(/\/pipeline\?balance=fully-paid$/);
      await expect(page.getByText(manager?"3 matching leads · 3 paid in full":"2 matching leads · 2 paid in full",{exact:true})).toBeVisible();
      await page.getByRole("button",{name:"leads from Home",exact:true}).tap();
      await expect(page.getByText(manager?"5 leads company-wide · 3 paid in full":"4 leads · 2 paid in full",{exact:true})).toBeVisible();
      await expect(page.locator(".cardList").getByRole("button",{name:"Fictional B",exact:true})).toBeVisible();
      await page.getByRole("button",{name:"outstanding from Home",exact:true}).tap();
      await expect(page.getByText("1 matching lead · 0 paid in full",{exact:true})).toBeVisible();
      await expect(page.locator(".cardList").getByRole("button",{name:"Fictional B",exact:true})).toBeVisible();
      await page.getByRole("button",{name:"Stage from Home",exact:true}).tap();
      await expect(page.getByText(manager?"2 matching leads · 2 paid in full":"1 matching lead · 1 paid in full",{exact:true})).toBeVisible();
      await page.getByRole("button",{name:"Assignee from Home",exact:true}).tap();
      await expect(page.getByText(manager?"1 matching lead · 1 paid in full":"4 leads · 2 paid in full",{exact:true})).toBeVisible();
      console.log(manager?"Management fixture passed":"Staff fixture passed");
    } finally { await browser.close(); }
  }
})().catch((err)=>{ console.error(err); process.exitCode=1; });
