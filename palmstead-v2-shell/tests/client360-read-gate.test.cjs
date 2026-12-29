const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const ts=require('typescript');
const vm=require('node:vm');
const path=require('node:path');
// Execute the real hook's transpiled logic with explicit service and observer
// doubles. The mounted browser test separately checks actual React/Supabase.
const source=readFileSync(path.resolve(__dirname,'../src/webnext/features/clients/hooks/useClientRelatedData.ts'),'utf8');
function run(profile,ids,demoMode=false){
  const calls=[],observers=[];
  const record=(name)=>(...args)=>{calls.push([name,...args]);return Promise.resolve([{name,args}])};
  const ds={
    siteVisits:{listAll:record('visitsAll'),listForAgent:record('visitsAgent')},allocationRequests:{list:record('allocations')},
    contractRequests:{list:record('requests')},complaints:{listAll:record('complaintsAll'),listForAgent:record('complaintsAgent')},
    contracts:{list:record('contracts')},contractGenerations:{list:record('generations')},activityLog:{listForLead:record('activity')},
    payments:{listForLead:record('demoPayments')}
  };
  const modules={
    '@tanstack/react-query':{useQuery:options=>{observers.push(options);return {data:{warm:true},isLoading:false,error:null}}},
    react:{useMemo:callback=>callback()},
    '@/lib/supabase.client':{requireSupabase:()=>({fixture:true})},
    '../../payments/lib/readPaymentEvidence':{readPaymentsForVisibleLeads:record('payments')},
    '../lib/readClientHistory':{readClientActivity:record('scopedActivity'),readClientContracts:record('scopedContracts'),readClientContractGenerations:record('scopedGenerations'),readClientContractRequests:record('scopedRequests')},
    '../../../data/source':{getDataSource:()=>ds},
    '../../../auth/useSessionStore':{useSessionStore:fn=>fn({profile,demoMode})}
  };
  const exports={};
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  vm.runInNewContext(compiled,{exports,require:m=>{assert.ok(modules[m],m);return modules[m]},Set,Promise});
  const result=exports.useClientRelatedData(ids);
  return {calls,observers,result,read:async()=>Promise.all(observers.filter(x=>x.enabled).map(x=>x.queryFn({signal:new AbortController().signal})))};
}
test('unresolved and unmatched identities never enable either real hook query or display warm data',async()=>{
  for(const role of ['agent','manager'])for(const profile of [null,{key:'',role,active:true},{key:'actor',role,active:false},{key:'actor',role,active:true}]){
    for(const ids of [[],...(profile?.active && profile?.key?[]:[['lead-a']])]){
      const r=run(profile,ids);
      assert.equal(r.observers.length,2);assert.ok(r.observers.every(x=>x.enabled===false));
      assert.equal(r.result.data,undefined);assert.equal(r.result.isLoading,false);assert.equal(r.result.error,null);
      await r.read();assert.equal(r.calls.length,0);
    }
  }
});
test('resolved two-lead client retains exact role-specific services, legacy visits/cases and ledger scope',async()=>{
  for(const role of ['agent','manager']){
    const r=run({key:'actor',role,active:true},['lead-b','lead-a','lead-a']);
    assert.ok(r.observers.every(x=>x.enabled===true));
    await r.read();
    const names=r.calls.map(x=>x[0]).sort();
    assert.deepEqual(names,['scopedActivity','allocations','scopedContracts','scopedGenerations','payments','scopedRequests',role==='manager'?'visitsAll':'visitsAgent',role==='manager'?'complaintsAll':'complaintsAgent'].sort());
    for(const key of ['scopedActivity','scopedContracts','scopedGenerations','scopedRequests']) {
      const call=r.calls.find(x=>x[0]===key);
      assert.deepEqual(Array.from(call[2]),['lead-a','lead-b']);
      assert.ok(call[3] instanceof AbortSignal);
    }
    assert.deepEqual(Array.from(r.calls.find(x=>x[0]==='payments')[2]),['lead-a','lead-b']);
    assert.equal(r.observers[1].queryKey[1],'actor');assert.equal(r.observers[1].queryKey[2],role);
    const switched=run({key:'other',role,active:true},['lead-c']);
    assert.notEqual(switched.observers[1].queryKey[1],r.observers[1].queryKey[1]);
    assert.deepEqual(Array.from(switched.observers[1].queryKey[3]),['lead-c']);
  }
});

test('demo keeps the existing service and per-lead activity readers',async()=>{
  const r=run({key:'actor',role:'manager',active:true},['lead-b','lead-a'],true);
  await r.read();
  assert.deepEqual(r.calls.filter(x=>x[0]==='activity').map(x=>x[1]),['lead-a','lead-b']);
  assert.deepEqual(r.calls.filter(x=>x[0]==='demoPayments').map(x=>x[1]),['lead-a','lead-b']);
  assert.ok(!r.calls.some(x=>x[0].startsWith('scoped')));
});
