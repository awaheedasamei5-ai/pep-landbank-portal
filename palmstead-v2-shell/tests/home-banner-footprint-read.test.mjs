import assert from "node:assert/strict";
import {registerHooks} from "node:module";
import test from "node:test";
const s=Symbol.for("fixture.home-footprint");
const b="globalThis[Symbol.for('fixture.home-footprint')]";
const moduleFor=code=>({url:"data:text/javascript,"+encodeURIComponent(code),shortCircuit:true});
const hooks=registerHooks({resolve(name,c,next){
  if(c.parentURL?.endsWith("/use-home-banner-footprint.ts")){
    if(name==="@tanstack/react-query")return moduleFor("export const useQuery=opts=>opts;");
    if(name==="@/lib/supabase.client")return moduleFor(`export const requireSupabase=()=>${b}.sb;`);
    if(name==="@/stores/auth/auth-store")return moduleFor(`export const useAuthStore=select=>select({profile:${b}.actor});`);
    if(name==="@/webnext/auth/useSessionStore")return moduleFor(`export const useSessionStore=select=>select({demoMode:${b}.demo});`);
    if(name==="@/webnext/data/source")return moduleFor(`export const getDataSource=()=>({banners:{list:async()=>${b}.rows}});`);
    if(name==="@/lib/palmstead/home-reporting-period")return next(new URL("../src/lib/palmstead/home-reporting-period.ts",import.meta.url).href,c);
  }
  return next(name,c);
}});
const {useHomeBannerFootprint}=await import("../src/app/(main)/dashboard/default/_components/use-home-banner-footprint.ts");
const b1={id:"east",area:"East",name:"Fixture banner",status:"placed",lat:5,lng:-1};
function fixture(t,{count=1,demo=false,actor={key:"fixture",role:"manager"}}={}){
 const queries=[];
 const request={select(col,opts){queries.push([col,opts]);return this;},order(col){queries.push(col);return this;},
   abortSignal(signal){signal.throwIfAborted();return Promise.resolve({data:[b1],count,error:null});}};
 globalThis[s]={actor,demo,rows:[{...b1,image:"unused-local-fixture",notes:"unused-local-fixture"}],sb:{from(table){queries.push(table);return request;}}};
 t.after(()=>delete globalThis[s]);return queries;
}
const run=q=>q.queryFn({signal:new AbortController().signal});
test("Home loads only six visible fields and never fetches Banner media or notes",async t=>{
 const seen=fixture(t);const q=useHomeBannerFootprint();
 assert.deepEqual(q.queryKey,["banners","home-footprint","fixture","manager",false]);
 assert.deepEqual(await run(q),[b1]);assert.deepEqual(seen,["banners",["id,name,area,status,lat,lng",{count:"exact"}],"updated_at","id"]);
});
test("incomplete Banner counts cannot reach the Home register",async t=>{
 fixture(t,{count:2});await assert.rejects(run(useHomeBannerFootprint()),/could not verify/);
});
test("demo mode strips media and does not contact the database",async t=>{
 const seen=fixture(t,{demo:true});assert.deepEqual(await run(useHomeBannerFootprint()),[b1]);assert.equal(seen.length,0);
});
test("no signed-in actor means no Banner query",t=>{
 fixture(t,{actor:null});assert.equal(useHomeBannerFootprint().enabled,false);
});
test.after(()=>hooks.deregister());
