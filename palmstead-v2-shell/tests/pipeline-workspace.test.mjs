import assert from 'node:assert/strict';
import test from 'node:test';
import {readWorkspaceLead,workspaceOwner} from '../src/webnext/features/pipeline/lib/pipelineWorkspace.ts';

const a={key:'fixture-a',role:'agent'}, b={key:'fixture-b',role:'agent'}, m={key:'fixture-manager',role:'manager'};
const personalA={id:'lead-a',agent:a.key,name:'Same fictional name'};
const personalB={id:'lead-b',agent:b.key,name:'Same fictional name'};
const company={id:'lead-company',agent:'company',assignedAgentKey:a.key,name:'Same fictional name'};
const records=[personalA,personalB,company];
function get(id, owner){
  return Promise.resolve(records.find(r=>r.id===id&&(owner===undefined||r.agent===owner)));
}
test('staff resolves only exact personal lead in My Pipeline',async()=>{
  assert.equal(await readWorkspaceLead(get,personalA.id,'pipeline',a),personalA);
  assert.equal(await readWorkspaceLead(get,personalB.id,'pipeline',b),personalB);
  assert.equal(await readWorkspaceLead(get,company.id,'pipeline',a),null);
  assert.equal(await readWorkspaceLead(get,personalB.id,'pipeline',a),null);
});
test('company ownership remains separate even for Management and assigned handlers',async()=>{
  assert.equal(await readWorkspaceLead(get,company.id,'company',a),company);
  assert.equal(await readWorkspaceLead(get,personalA.id,'company',a),null);
  assert.equal(await readWorkspaceLead(get,personalB.id,'company',m),null);
  assert.equal(workspaceOwner('company',m),'company');
});
test('only Management combines scopes in the pipeline route',async()=>{
  for(const entry of records) assert.equal(await readWorkspaceLead(get,entry.id,'pipeline',m),entry);
  assert.equal(workspaceOwner('pipeline',a),a.key);
  assert.equal(workspaceOwner('pipeline',m),undefined);
});
test('invalid, missing or mismatched record responses do not mount the workspace', async()=>{
  const quiet=async()=>{throw new Error('should not read')};
  assert.equal(await readWorkspaceLead(quiet,'','pipeline',a),null);
  assert.equal(await readWorkspaceLead(quiet,personalA.id,'pipeline',{key:''}),null);
  assert.equal(await readWorkspaceLead(async()=>personalB,personalA.id,'pipeline',a),null);
  assert.equal(await readWorkspaceLead(async()=>({id:personalA.id,agent:b.key}),personalA.id,'pipeline',a),null);
  await assert.rejects(readWorkspaceLead(async()=>{throw new Error('fixture unavailable')},personalA.id,'pipeline',a),/fixture unavailable/);
});
