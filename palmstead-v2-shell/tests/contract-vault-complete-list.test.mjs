import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";

const source=readFileSync(new URL("../src/webnext/features/contracts/lib/readContractVaultList.ts", import.meta.url),"utf8").replace(/^import .*;$/gm,"").replace(/^export /gm,"");
const {readCompleteVaultPages,readVaultGenerations,readVaultLogs,hasActiveContractForLead}=new Function('mapContractGenerationRow','mapContractRow',stripTypeScriptTypes(source)+';return {readCompleteVaultPages,readVaultGenerations,readVaultLogs,hasActiveContractForLead};')(r=>r,r=>r);
const rows=Array.from({length:1207},(_,i)=>({id:String(i).padStart(5,'0')}));
test("complete Vault paging handles >1000 rows and API cap below our page size",async()=>{
 const ranges=[];
 const result=await readCompleteVaultPages(async(from,to)=>{ranges.push([from,to]);return {data:rows.slice(from,Math.min(to+1,from+150)),count:rows.length,error:null}});
 assert.deepEqual(result,rows);assert.equal(ranges[1][0],150);assert.equal(result.at(-1).id,'01206');
});
test("missing, changed-count, duplicate, and failed pages never return a partial success",async()=>{
 for(const failure of ['empty','count','duplicate','error']) {
  let calls=0;await assert.rejects(()=>readCompleteVaultPages(async(from,to)=>{
   calls++;if(calls===1)return {data:rows.slice(0,200),count:rows.length,error:null};
   if(failure==='empty')return {data:[],count:rows.length,error:null};
   if(failure==='count')return {data:rows.slice(from,to+1),count:rows.length+1,error:null};
   if(failure==='duplicate')return {data:[rows[0]],count:rows.length,error:null};
   return {data:null,count:null,error:Error('fixture page failure')};
  }));
 }
});
function client(data, errors={}) {
 const queries=[];
 return {queries,from(table){const q={table,filters:{}};queries.push(q);const b={
  select(columns,options){q.columns=columns;q.options=options;return b},order(column){q.order=column;return b},
  eq(key,val){q.filters[key]=val;return b},is(key,val){q.filters[key]=val;return b},abortSignal(signal){q.signal=signal;return b},
  range(from,to){q.range=[from,to];const list=data[table]??[];return Promise.resolve({data:list.slice(from,to+1),count:list.length,error:errors[table]??null});},
  limit(n){q.limit=n;return Promise.resolve({data:(data[table]??[]).slice(0,n),error:errors[table]??null})}
 };return b}};
}
test("metadata-only Vault queries use exact stable pages and optional client scope",async()=>{
 const c=client({contract_generations:[{id:'one',vault_site:'nova-royal',vault_plot_id:'NR-17',vault_revision:'old-id'},{id:'two',vault_site:'nova-royal',vault_plot_id:17}],contracts:[{id:'log'}]});
 const signal=new AbortController().signal;
 const generations=await readVaultGenerations(c,'specific-lead',signal);await readVaultLogs(c,'specific-lead',signal);
 assert.deepEqual(generations[0].field_values_snapshot,{contractSite:'nova-royal',registrationPlotId:'NR-17',revisionOfGenerationId:'old-id'});
 assert.deepEqual(generations[1].field_values_snapshot,{contractSite:'nova-royal'});
 for(const q of c.queries){assert.equal(q.filters.lead_id,'specific-lead');assert.equal(q.order,'id');assert.equal(q.options.count,'exact');assert.equal(q.signal,signal);assert.notEqual(q.columns,'*');assert.ok(!q.columns.includes('content_snapshot'));}
});
test("duplicate preflight is exact lead scoped, active only and blocks on either lookup failure",async()=>{
 for(const table of ['contract_generations','contracts']){
  const c=client({[table]:[{id:'old-record'}]});assert.equal(await hasActiveContractForLead(c,'target'),true);
  for(const q of c.queries){assert.equal(q.columns,'id');assert.equal(q.filters.lead_id,'target');assert.equal(q.filters.voided_at,null);assert.equal(q.limit,1);}
 }
 const c=client({});assert.equal(await hasActiveContractForLead(c,'target'),false);
 await assert.rejects(hasActiveContractForLead(client({}, {contracts:Error('failure')}),'target'),/could not be verified/);
});
