const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const original = { id:'issued-a', leadId:'lead-a', pdfStoragePath:'fixture.pdf',
  fieldValuesSnapshot:{clientLegalName:'Fictional A'} };
const a = {id:'lead-a',name:'Fictional A'}, b = {id:'lead-b',name:'Fictional B'};
const preview = 'SelectedLeadPreview';
const ok = data => ({isSuccess:true,data});
const script = ts.transpile(readFileSync('src/webnext/features/contracts/screens/ContractGeneratorScreen.tsx','utf8')
  .replace('function SelectedLeadPreview(', 'function UnusedSelectedLeadPreview('), {
    jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop:true,
  });

function render({ url='?correct=issued-a&lead=lead-a', generations=ok([original]), leads=ok([a,b]),
  role='agent', canGenerate=true, workspace=null } = {}) {
  const exports = {}, retries=[], access=[];
  const jsx=(type,props)=>({type,...props});
  const withRetry=(v,name)=>({...v,refetch:()=>retries.push(name)});
  const deps={
    '../../../shared/lib/plotSizeCatalog': require('../src/webnext/shared/lib/plotSizeCatalog.ts'),
    'react/jsx-runtime':{jsx,jsxs:jsx,Fragment:'Fragment'},
    react:{useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useEffect:()=>{}},
    'next/navigation':{useSearchParams:()=>new URLSearchParams(url)},
    'next/link':'Link',
    '../../payments/hooks/useLogPayment':{useAllLeads:(enabled=true)=>{access.push(enabled);return withRetry(leads,'lead');}},
    '../hooks/useContractTemplates':{useContractGenerations:()=>withRetry(generations,'source')},
    '../hooks/useContractRequests':{useCanFulfilContracts:()=>canGenerate},
    '../hooks/useContracts':{useContracts:()=>ok([])},
    '../hooks/useContractWorkspaceDraft':{useContractWorkspaceDraft:()=>ok(workspace)},
    '../hooks/useContractDrafts':{useContractDrafts:()=>ok([])},
    '../../../auth/useSessionStore':{useSessionStore:fn=>fn({profile:{key:'fictional',role}})},
  };
  runInNewContext(script,{exports,SelectedLeadPreview:preview,crypto:{randomUUID:()=> 'fixture-uuid'},require(id) {
    return deps[id]??new Proxy({}, {get:(_target,key)=>String(key)});
  }});
  function walk(node) {
    if (Array.isArray(node)) return node.flatMap(walk);
    if (!node || typeof node!=='object') return [];
    if (typeof node.type==='function') {
      if (node.type.name==='WalkInClientForm') return [{type:'WalkInClientForm'}];
      return walk(node.type(node));
    }
    return [node,...walk(node.action),...walk(node.children)];
  }
  const tree=walk(exports.ContractGeneratorScreen());
  return {tree,retries,access,form:tree.find(v=>v.type===preview),
    hasPicker:tree.some(v=>v.id==='contract-client-search' || v['aria-label']==='Purchase type' || v.type==='WalkInClientForm'),
    vault:tree.some(v=>v.href==='/dashboard/contract-of-sale/vault')};
}

test('correction never opens a new-client path on loading, missing or failed reads',()=>{
  for (const state of [
    {leads:{isPending:true,data:[b]}},{leads:ok([b])},{generations:{isPending:true}},
    {generations:ok([])},{url:'?correct=issued-a&lead=lead-b'},{url:'?correct='},
  ]) {
    const result=render(state);
    assert.equal(result.hasPicker,false);
    assert.equal(result.form,undefined);
    assert.equal(result.vault,true);
  }
  const failed=render({leads:{isError:true,data:[b]}});
  failed.tree.find(v=>v.children==='Retry' && typeof v.onClick==='function').onClick();
  assert.deepEqual(failed.retries,['source','lead']);
  assert.equal(render({leads:ok([a,b])}).form.lead,a);
});

test('authorized linked and standalone corrections preserve purchaser without a change action',()=>{
  for(const role of ['agent','manager']){
    const linked=render({role});
    assert.equal(linked.hasPicker,false);
    assert.equal(linked.form.lead,a);
    assert.equal(linked.form.onChange,undefined);
    assert.equal(linked.form.correctionSourceId,'issued-a');
    const standalone=render({role,url:'?copy=issued-a',generations:ok([{...original,leadId:null}])});
    assert.equal(standalone.form.lead.name,'Fictional A');
    assert.equal(standalone.form.isWalkIn,true);
    assert.deepEqual(standalone.access,[false]);
  }
  assert.equal(render({canGenerate:false}).form,undefined);
  assert.equal(render({url:''}).hasPicker,true);
});

test('resumed correction keeps saved edits, but refuses an inconsistent purchaser link',()=>{
  const workspace={id:'draft-a',updatedAt:'fixture-date',leadId:'lead-a',
    payload:{correctionSourceId:'issued-a',clientLegalName:'Fictional A, edited'}};
  const entry={url:'?draft=draft-a',workspace};
  const saved=render(entry);
  assert.equal(saved.form.lead,a);
  assert.equal(saved.form.workspaceIdentity.id,'draft-a');
  assert.equal(saved.form.copyFields,workspace.payload);
  const bad=render({...entry,workspace:{...workspace,leadId:'lead-b'}});
  assert.equal(bad.form,undefined);
  assert.equal(bad.hasPicker,false);
});
