const fs=require("node:fs"), vm=require("node:vm"), ts=require("typescript"), assert=require("node:assert/strict"), {test}=require("node:test")
const lib=require("../src/webnext/features/site-visits/lib/dutyRosterPreview.ts")
const clock="2027-01-04T00:15:00Z"
test("bounded windows stay Monday to Sunday across the year boundary",()=>{
  const now=new Date(clock)
  assert.deepEqual(lib.rosterRange(-4,now),{from:"2026-12-07",through:"2027-01-03"})
  assert.deepEqual(lib.rosterRange(0,now),{from:"2027-01-04",through:"2027-01-31"})
  assert.deepEqual(lib.rosterRange(4,now),{from:"2027-02-01",through:"2027-02-28"})
  for(const offset of [-8,-5,-1,0.5,49]) assert.throws(()=>lib.rosterRange(offset,now))
})
test("forecast export retains its 52 Monday-to-Sunday weeks",()=>{
  assert.deepEqual(lib.forecastYearRange(new Date(clock)),{from:"2027-01-04",through:"2028-01-02"})
})
const actual={duty_date:"2027-01-03",site:"Fictional Sunday",slot_time:"11:30",manager_name:"Test Manager",status:"assigned"}
const planned={...actual,duty_date:"2026-12-28",site:"Fictional placeholder",status:"projected"}
function mount({management=true, failure=false, fixture=[actual,planned]}={}) {
  let cursor=0,opt=[],file,blob;
  const states=[], requests=[], exports={};
  class FixedDate extends Date {constructor(...x){super(...(x.length?x:[clock]))} static now(){return +new Date(clock)}}
  function el(type,props){return {type,...props}}
  const ok=(data)=>({isSuccess:true,data,refetch:()=>{}})
  const modules={
    react:{useState:(init)=>{const i=cursor++;if(!(i in states))states[i]=init;return[states[i],val=>states[i]=typeof val==="function"?val(states[i]):val]},useEffect:()=>{},useRef:()=>({current:null})},
    "react/jsx-runtime":{jsx:el,jsxs:el,Fragment:"Fragment"},
    "@tanstack/react-query":{useQuery:(q)=>{opt.push(q);if(q.queryKey[1]==="rosterForecast")return ok([]);return q.queryKey[3]==="2026-12-07"?(failure?{isError:true,refetch:()=>{}}:ok(fixture.filter(x=>!["projected","needs_cover"].includes(x.status)))):ok([])}},
    "lucide-react":new Proxy({}, {get:(_,k)=>k}),
    "./DutyHandoverDialog":{DutyHandoverDialog:"DutyHandoverDialog"},
    "@/lib/supabase.client":{requireSupabase:()=>({rpc:(name,args)=>{requests.push({name,args});return Promise.resolve({data:fixture,error:null})}})},
    "../lib/dutyRosterPreview":lib,
  }
  const src=fs.readFileSync("src/webnext/features/site-visits/components/DutyRosterPreview.tsx","utf8")
  vm.runInNewContext(ts.transpile(src,{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS}),{
    exports,Date:FixedDate,Intl,AbortController,Blob,
    URL:{createObjectURL:(b)=>{blob=b;return "blob:fixture"},revokeObjectURL:()=>{}},
    document:{body:{append:()=>{}},createElement:()=>({click(){file=this.download},remove(){}})},
    window:{setTimeout:()=>{}},require:id=>modules[id],
  })
  const render=()=>{cursor=0;opt=[];return walk(exports.DutyRosterPreview({profileScope:"fixture",isManagement:management}))}
  const click=(label)=>render().find(x=>x.type==="button"&&str(x.children).includes(label)).onClick()
  return {render,click,requests,opts:()=>opt,csv:()=>blob.text(),file:()=>file}
}
function walk(r){if(Array.isArray(r))return r.flatMap(walk);if(!r||typeof r!=="object")return [];return[r,...walk(r.children)]}
function str(r){if(Array.isArray(r))return r.map(str).join(" ");if(r&&typeof r==="object")return str(r.children);return typeof r==="string"?r:""}
test("previous window requests the exact historical dates, disables forecast and removes mutation controls",async()=>{
  const view=mount()
  view.click("Previous four weeks")
  const nodes=view.render(), reads=view.opts();
  const rpc=await reads[0].queryFn()
  assert.deepEqual(structuredClone(view.requests),[{name:"list_site_visit_roster_preview",args:{p_from:"2026-12-07",p_through:"2027-01-03"}}])
  assert.deepEqual(Array.from(rpc,r=>r.site),["Fictional Sunday"])
  assert.equal(reads[1].enabled,false)
  assert.equal(nodes.some(n=>n.id==="site-visit-provisional-rota"||n.type?.name==="RosterConfirmationQueue"),false)
  assert.equal(nodes.some(n=>n.type==="button"&&str(n.children).includes("Hand over duty")),false)
  assert.equal(nodes.find(n=>n.type==="button"&&str(n.children).includes("Previous four weeks")).disabled,true)
})
test("history CSV is scoped and Current restores forecast and management queue",async()=>{
  const view=mount()
  view.click("Previous four weeks"); view.click("Download roster")
  assert.equal(view.file(),"site-visit-duty-roster-2026-12-07-to-2027-01-03.csv")
  assert.match(await view.csv(),/2027-01-03.*Fictional Sunday/)
  assert.doesNotMatch(await view.csv(),/Fictional placeholder/)
  view.click("Back to current four weeks")
  const nodes=view.render()
  assert.equal(view.opts()[1].enabled,true)
  assert.equal(nodes.some(n=>n.type?.name==="RosterConfirmationQueue"),true)
  view.click("Next four weeks"); view.render()
  assert.equal(view.opts()[0].queryKey[3],"2027-02-01")
})
test("failure never displays the verified-empty state or enables export",()=>{
  const view=mount({failure:true})
  view.click("Previous four weeks")
  const nodes=view.render()
  assert.equal(nodes.some(n=>n.role==="alert"),true)
  assert.equal(nodes.some(n=>n.type?.name==="RosterState"&&str(n.children).includes("No confirmed")),false)
  assert.equal(nodes.some(n=>n.type?.name==="RosterState"&&str(n.children).includes("No recorded duties")),false)
  assert.equal(nodes.find(n=>n.type==="button"&&str(n.children).includes("Download roster")).disabled,true)
})
test("decoder refuses dates outside the exact requested history window",()=>{
  assert.throws(()=>lib.decodeRosterRows([{...actual,duty_date:"2027-01-04"}],"2026-12-07","2027-01-03"))
})

test("an authorized non-management viewer can review history without management controls",async()=>{
  const view=mount({management:false})
  view.click("Previous four weeks")
  let nodes=view.render()
  assert.equal(nodes.some(n=>n.type?.name==="RosterConfirmationQueue"||n.type==="DutyHandoverDialog"),false)
  assert.deepEqual(Array.from(await view.opts()[0].queryFn(),r=>r.site),["Fictional Sunday"])
  view.click("Back to current four weeks")
  nodes=view.render()
  assert.equal(nodes.some(n=>n.type?.name==="RosterConfirmationQueue"),false)
})
test("verified empty history disables downloads",()=>{
  const view=mount({fixture:[planned]})
  view.click("Previous four weeks")
  const nodes=view.render()
  assert.equal(nodes.some(n=>n.type?.name==="RosterState"&&str(n.children).includes("No recorded duties")),true)
  assert.equal(nodes.find(n=>n.type==="button"&&str(n.children).includes("Download roster")).disabled,true)
})
