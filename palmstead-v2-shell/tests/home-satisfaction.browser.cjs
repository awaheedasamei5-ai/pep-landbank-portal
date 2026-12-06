/* Exact Home feedback component in synthetic read states, no external traffic. */
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path"), ts=require("typescript");
const React=require("react");const {renderToStaticMarkup}=require("react-dom/server");
const {chromium,expect}=require("@playwright/test");
const d=path.resolve(__dirname,"../src/app/(main)/dashboard/default/_components");
const src=fs.readFileSync(path.join(d,"home-satisfaction-panel.tsx"),"utf8");
const css=fs.readFileSync(path.join(d,"home-satisfaction-panel.module.css"),"utf8");
const styleMap=Object.fromEntries([...css.matchAll(/\.([a-zA-Z]\w*)/g)].map(([,k])=>[k,k]));
const code=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}}).outputText;
const font=scale=>`:root{font-size:${16*scale}px;--border:#ccc;--foreground:#111;--card:#fff;--muted-foreground:#444;--primary:#146b50;--ring:#08a}*{box-sizing:border-box}body{margin:0;padding:8px;font-family:system-ui}h2,p,small{margin:0} ${css}`;
function exactComponent(actor,status,flag){
 const mod={exports:{}};
 const mocks={
   "react/jsx-runtime":require("react/jsx-runtime"),
   "@tanstack/react-query":{useQuery:()=>status},
   "lucide-react":{ArrowUpRight:()=>null,MessageSquareHeart:()=>null},
   "@/app/(main)/dashboard/_components/portal-route-link":{default:p=>React.createElement("a",p)},
   "@/lib/palmstead/home-satisfaction":{parseHomeSatisfaction:()=>{throw Error("No remote read in this test");}},
   "@/lib/supabase.client":{requireSupabase:()=>{throw Error("No remote read in this test");}},
   "@/stores/auth/auth-store":{useAuthStore:select=>select({profile:actor})},
   "@/webnext/auth/useSessionStore":{useSessionStore:select=>select({demoMode:false})},
   "./home-satisfaction-panel.module.css":{default:styleMap},
 };
 new Function("module","exports","require","process",code)(mod,mod.exports,k=>mocks[k],{env:{NEXT_PUBLIC_HOME_SATISFACTION:flag}});
 return renderToStaticMarkup(React.createElement(mod.exports.HomeSatisfactionPanel));
}
(async()=>{
 const period={scope:"mine",from:"2026-09-08",through:"2026-12-06"};
 const role=kind=>({key:"fictional",active:true,role:kind});
 assert.equal(exactComponent(role("agent"),{},"false"),"");
 assert.equal(exactComponent({...role("agent"),active:false},{},"true"),"");
 for(const [width,scale] of [[320,2],[390,1],[1440,1]]){
  const browser=await chromium.launch({executablePath:process.env.PALMSTEAD_CHROMIUM_EXECUTABLE||undefined,args:["--no-sandbox","--disable-dev-shm-usage","--no-zygote","--single-process"]});
  try{
    const context=await browser.newContext({viewport:{width,height:940},offline:true,reducedMotion:"reduce"});
    const p=await context.newPage();
    const update=(actor,status)=>p.setContent(`<style>${font(scale)}</style>${exactComponent(actor,status,"true")}`);
    await update(role("agent"),{data:{...period,state:"insufficient",responses:null,average:null,positivePercent:null}});
    await expect(p.getByText(/Fewer than 5 ratings/)).toBeVisible();
    await expect(p.getByRole("meter")).toHaveCount(0);
    await expect(p.getByRole("link")).toHaveCount(0);
    await update(role("manager"),{data:{...period,scope:"company",state:"rated",responses:6,average:2,positivePercent:0}});
    await expect(p.getByRole("meter")).toHaveAttribute("value","0");
    await expect(p.getByText("0%",{exact:true})).toBeVisible();
    await expect(p.getByRole("link")).toHaveAttribute("href","/dashboard/site-visits/experience");
    assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth),width);
    await update(role("manager"),{isError:true,data:{...period,scope:"company",state:"rated",responses:6,average:2,positivePercent:0}});
    await expect(p.getByText("Feedback could not be verified.")).toBeVisible();
    await expect(p.getByRole("meter")).toHaveCount(0);
    console.log(`${width}px at ${scale*100}%: small samples, genuine zero, protected details and failure states passed`);
  }finally{await browser.close();}
 }
})().catch(error=>{console.error(error);process.exitCode=1;});
