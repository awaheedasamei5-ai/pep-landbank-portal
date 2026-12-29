const assert=require('node:assert/strict');
const {test}=require('node:test');
const {readFileSync}=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
const source=readFileSync('src/webnext/features/pipeline/hooks/usePayments.ts','utf8');
function run(profile,demoMode,leadId){
 let options,calls=[];
 const modules={
  '@tanstack/react-query':{useQuery:o=>{options=o;return o}},
  '@/lib/supabase.client':{requireSupabase:()=>({fixture:true})},
  '../../payments/lib/readPaymentEvidence':{readPaymentsForVisibleLeads:(client,ids,signal)=>{calls.push({mode:'live',client,ids,signal});return Promise.resolve([])}},
  '../../../data/source':{getDataSource:mode=>({payments:{listForLead:id=>{calls.push({mode:'demo',id,demoMode:mode});return Promise.resolve([])}}})},
  '../../../auth/useSessionStore':{useSessionStore:fn=>fn({profile,demoMode})}
 };
 const exports={};
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(compiled,{exports,require:id=>{assert.ok(modules[id],id);return modules[id]}});
 exports.usePayments(leadId);
 return {options,calls};
}
test('verified active exact lead scopes the counted payment query; demo keeps its own data reader',async()=>{
 const profile={key:'fixture',role:'agent',active:true}, signal=new AbortController().signal;
 const live=run(profile,false,'lead');
 assert.equal(live.options.enabled,true);assert.equal(live.options.retry,false);
 assert.deepEqual(Array.from(live.options.queryKey),['payments','lead','fixture','agent',false]);
 await live.options.queryFn({signal});assert.equal(live.calls[0].mode,'live');assert.deepEqual(Array.from(live.calls[0].ids),['lead']);assert.equal(live.calls[0].signal,signal);
 const demo=run(profile,true,'lead');await demo.options.queryFn({signal});assert.deepEqual(demo.calls,[{mode:'demo',id:'lead',demoMode:true}]);
 for(const [p,id] of [[null,'lead'],[{...profile,active:false},'lead'],[profile,'']])assert.equal(run(p,false,id).options.enabled,false);
});
