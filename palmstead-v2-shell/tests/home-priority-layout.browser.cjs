/* Exact Overview agenda, Sales cards and page order rendered with offline fixture data. */
const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),ts=require("typescript"),React=require("react");
const {renderToStaticMarkup}=require("react-dom/server");const {chromium,expect}=require("@playwright/test");
const home=path.resolve(__dirname,"../src/app/(main)/dashboard/default");
const cssNames=["home-agenda-register.module.css","home-workspace.module.css","home-desktop.module.css"];
const styles=Object.fromEntries(cssNames.map(n=>[n,fs.readFileSync(path.join(home,"_components",n),"utf8")]));
const el=React.createElement; const empty=()=>null, box=({children})=>el("div",null,children);
const example=(id,more={})=>({id,visitDate:"2099-06-16",visitTime:"09:00",status:"Booked",name:"Fixture client "+id,site:"Fixture site",agentName:"Fixture agent",...more});
const long="Long location name and additional instructions ".repeat(12)+"Last visible text";
function markup(role,schedule,visits,sales){
 const mocks={
   "next/image":{default:empty}, "@/app/(main)/dashboard/_components/portal-route-link":{default:({prefetch,...p})=>el("a",p)},
   "lucide-react":new Proxy({},{get:()=>empty}),"@tanstack/react-query":{useQuery:()=>visits},
   "@/components/ui/badge":{Badge:box},"@/components/ui/card":{Card:box,CardContent:box,CardHeader:box,CardTitle:box},
   "@/lib/palmstead/home-drilldown":require("../src/lib/palmstead/home-drilldown.ts"),
   "@/lib/palmstead/format":{today:()=>"2099-06-15",num:Number},
   "@/lib/permissions/use-navigation-access":{canOpenNavigationItem:()=>true,useNavigationAccess:()=>({data:{}})},
   "@/stores/auth/auth-store":{useAuthStore:fn=>fn({profile:{role,key:"fictional",name:"Sample Staff"}})},
   "../../announcements/_components/use-announcements":{useAnnouncements:()=>({data:[]})},
   "../../operations/_components/use-my-schedule":{useMySchedule:()=>schedule},
   "@/webnext/features/site-visits/hooks/useSiteVisits":{useSiteVisits:()=>visits},
   "@/webnext/auth/useSessionStore":{useSessionStore:fn=>fn({demoMode:false})},
   "@/webnext/data/source":{getDataSource:()=>null},
   "@/lib/palmstead/use-manager-overview":{useOverviewLeads:()=>({data:{totalLeads:12,fullyPaidCount:0,outstanding:"123456789.10"}}),useOverviewComplaints:()=>({isError:true,data:3})},
   "./_components/banner-overview":{BannerOverview:()=>el("h2",null,"Banner fixture")},
   "./_components/subscriber-overview":{SubscriberOverview:()=>el("h2",null,"Pipeline at a glance")},
   "./subscriber-overview":{SubscriberOverview:()=>el("h3",null,"Pipeline at a glance")},
   "./performance-overview":{PerformanceOverview:()=>el("h3",null,"Collections fixture")},
   "./_components/home-workspace":{HomeWorkspace:p=>sales?p.sales:p.overview}
 };
 for(const [name,css] of Object.entries(styles)){
    const obj={default:Object.fromEntries([...css.matchAll(/\.([a-zA-Z]\w*)/g)].map(([,k])=>[k,k]))};
    mocks["./"+name]=obj;mocks["./_components/"+name]=obj;
 }
 function load(file){
   const code=ts.transpileModule(fs.readFileSync(path.join(home,file),"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
   const m={exports:{}};new Function("module","exports","require",code)(m,m.exports,k=>mocks[k]??require(k));return m.exports;
 }
 mocks["./home-currency"]=load("_components/home-currency.ts");
 mocks["./metric-cards"]=load("_components/metric-cards.tsx");
 mocks["./_components/workspace-home"]=load("_components/workspace-home.tsx");
 mocks["./_components/home-sales"]=load("_components/home-sales.tsx");
 return renderToStaticMarkup(el(load("page.tsx").default));
}
(async()=>{
 for(const [width,scale,role] of [[320,2,"agent"],[390,1,"manager"],[1440,1,"manager"]]){
  const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--no-zygote","--single-process"]});
  try{
   const page=await browser.newPage({viewport:{width,height:1000},reducedMotion:"reduce",offline:true});
   const visits={isSuccess:true,data:[example("a",{name:long}),example("b"),example("c"),example("cancel",{status:"Cancelled"}),example("deleted",{deletedAt:"2099-06-14"})]};
   const task={isSuccess:true,data:[{id:"todo-1",title:long,date:"2099-06-16",status:"open"}]};
   const render=(s,v,sales)=>page.setContent(`<style>:root{font-size:${scale*16}px;--primary:#146b50;--foreground:#121212;--muted:#eee;--card:#fff;--border:#ddd;--muted-foreground:#444;--ring:#069;--destructive:#a33}body{margin:0;padding:12px;font-family:system-ui}*{box-sizing:border-box}h2,h3,p{margin:0}.flex{display:flex}.flex-wrap{flex-wrap:wrap}.min-w-0{min-width:0}.inline-flex{display:inline-flex}.shortcuts a{max-inline-size:100%;overflow-wrap:anywhere}${Object.values(styles).join("\n")}</style>${markup(role,s,v,sales)}`);
   await render(task,visits,false);
   const pipeline=page.getByRole("heading",{name:"Pipeline at a glance"}), agenda=page.getByRole("heading",{name:"Today and next"});
   assert.ok((await pipeline.boundingBox()).y<(await agenda.boundingBox()).y);
   await expect(page.getByRole("link",{name:/Last visible text/}).last()).toHaveAttribute("href","/dashboard/site-visits/a");
   await expect(page.getByText("Fixture client cancel")).toHaveCount(0);
   await expect(page.getByText("Fixture client deleted")).toHaveCount(0);
   if(role==="agent") await expect(page.getByRole("heading",{name:"Coming up"})).toHaveCount(0);
   else {
      await expect(page.getByRole("link",{name:/Last visible text/}).first()).toHaveAttribute("href","/dashboard/operations?view=schedule&todo=todo-1&date=2099-06-16");
      const [a,b]=await page.locator(".panel").all(); const x=await a.boundingBox(),y=await b.boundingBox();
      if(width>1000){assert.ok(Math.abs(x.height-y.height)<1);assert.ok(Math.abs(x.y-y.y)<1);assert.ok(Math.abs((await a.locator("footer").boundingBox()).y-(await b.locator("footer").boundingBox()).y)<1);}
      else {assert.ok(x.y+x.height <= y.y);}
      await render({...task,isSuccess:false,isError:true},visits,false);
      await expect(page.getByText("Operations schedule could not load.")).toBeVisible();
      await expect(page.locator("a[href*=todo-1]")).toHaveCount(0);
   }
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   await render(task,visits,true);
   await expect(page.getByRole("heading",{name:role==="manager"?"Company Sales Overview":"My Sales Overview",exact:true})).toHaveCount(1);
   const saleHeader=page.locator(".salesHeader");
   assert.equal(await saleHeader.evaluate(el=>getComputedStyle(el).backgroundImage),"none");
   assert.equal(await saleHeader.evaluate(el=>getComputedStyle(el).backgroundColor),"rgba(0, 0, 0, 0)");
   assert.equal(await saleHeader.locator(".metricCard").count(),0);
   assert.equal(await page.locator(".metricCard svg").count(),0);
   assert.equal(await saleHeader.locator("p").count(),0);
   assert.equal(await saleHeader.evaluate(el=>el.nextElementSibling?.classList.contains("salesSummary")),true);
   const refs=await page.locator(".metricCard").evaluateAll(els=>els.map(a=>a.getAttribute("href")));
   assert.deepEqual(refs,["/dashboard/pipeline","/dashboard/pipeline?balance=fully-paid","/dashboard/pipeline?balance=outstanding","/dashboard/default/insights?metric=complaints"]);
   await expect(page.getByText("Unavailable",{exact:true})).toBeVisible();
   await expect(page.locator(".metricCard").nth(1)).toContainText("0");
   assert.ok((await page.locator(".metricCells").boundingBox()).y < (await page.getByRole("heading",{name:"Collections fixture"}).boundingBox()).y);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
   console.log(`${width}px at ${scale*100}%: priority, wrapping, role view, exact links and metric hierarchy passed`);
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
