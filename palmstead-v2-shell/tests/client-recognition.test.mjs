import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { recognizeClients, safeOwner, maskedPhone, recognitionNamePattern, recognitionSingleLetterWordPattern } from '../src/webnext/features/pipeline/components/recognition/recognition.ts';
const fixture = (id, agent, name, contact = '0244000000', extra = {}) => ({ id, agent, name, contact, ...extra });
const leads = [
  fixture('a','mine','Kwame Mensah','0244001122'),
  fixture('b','other','Kwame Mensah'),
  fixture('c','company','Kwame Mensah'),
  fixture('d','mine','Akosua Kwarteng'),
  fixture('e','mine','Kwame M.','0244002244'),
  fixture('f','mine','Kwame archived','0244000066',{deletedAt:'2026-12-09'}),
  fixture('g','mine','Kwame missing phone',''),
];
test('starts on one character, returns no other owners, archived rows or incomplete matches',()=>{
  assert.deepEqual(recognizeClients(leads,'k','mine').map(x=>x.id).sort(),['a','d','e']);
  assert.deepEqual(recognizeClients(leads,'kw','company').map(x=>x.id),['c']);
  assert.deepEqual(recognizeClients(leads,'kw',''),[]);
});
test('ranks exact names first, distinguishes names by phone and preserves every distinct deal',()=>{
  const results=recognizeClients([...leads,fixture('h','mine','Kwame Mensah','0244005566'),leads[0]],' kwame mensah ','mine');
  assert.deepEqual(results.map(x=>x.id).sort(),['a','h']);
  assert.equal(maskedPhone(results[0].contact),'Phone ending 1122');
  assert.equal(recognizeClients(leads,'mens','mine')[0].id,'a');
});
test('bulk suggestions stay bounded and input cannot widen scope',()=>{
  assert.equal(recognizeClients(Array.from({length:30},(_,i)=>fixture(String(i),'mine','K Name')),'k','mine').length,6);
  for(const input of ['',' ','%','_','*']) assert.deepEqual(recognizeClients(leads,input,'mine'),[]);
  assert.equal(safeOwner('mine','agent','other'),'');
  assert.equal(safeOwner('mine','agent','company'),'company');
  assert.equal(safeOwner('mine','manager','other'),'other');
});
test('site match chooses exact identity and owner while preserving current save checks',()=>{
  const code=readFileSync(new URL('../src/webnext/features/site-visits/screens/AddSiteVisitScreen.tsx',import.meta.url),'utf8');
  assert.match(code,/lead\.agent !== suggestionOwner/);
  assert.match(code,/setLeadSelection\(\{ identity: clientKey\(lead.name, lead.contact\), id: lead.id \}\)/);
  assert.match(code,/\(!recognizedId \|\| \(!!recognizedClient && finalCandidatesReady\)\)/);
  assert.match(code,/findDuplicateVisit/);
  assert.match(code,/leadId: selectedExistingLeadId/);
});
test('Add Lead selection neither submits nor overwrites and explicit duplicate confirmation is checked on save',()=>{
  const code=readFileSync(new URL('../src/webnext/features/pipeline/screens/AddLeadScreen.tsx',import.meta.url),'utf8');
  const pick=code.slice(code.indexOf('function chooseExistingClient'),code.indexOf('const bannerAreas'));
  assert.match(pick,/setValue\('name'/);
  assert.match(pick,/setValue\('contact'/);
  assert.doesNotMatch(pick,/mutate|navigate|setValue\('unitPrice'/);
  assert.match(code,/submitMatch && confirmedNewDeal !== submitIdentity/);
  assert.match(code,/target="_blank"/);
  assert.doesNotMatch(code,/useClients\(/);
});
test('database suggestion query is bounded, cancelable and scoped to the requested owner',()=>{
  const code=readFileSync(new URL('../src/webnext/features/pipeline/components/recognition/useRecognitionSearch.ts',import.meta.url),'utf8');
  assert.match(code,/eligible && settledNow/);
  assert.match(code,/\.eq\('agent_key', owner\)\.is\('deleted_at', null\)/);
  assert.match(code,/limit\(24\)\.abortSignal\(signal\)/);
  assert.doesNotMatch(code,/\.select\('\*'\)/);
});

test('cold name lookup matches surnames after two letters without accepting user wildcards', () => {
  assert.equal(recognitionNamePattern(' M '), 'M%');
  assert.equal(recognitionNamePattern(' Mens '), '%Mens%');
  assert.equal(recognitionNamePattern("O’Ne"), '%O’Ne%');
  assert.equal(recognitionNamePattern('Kwame  Mensah'), '%Kwame Mensah%');
  for (const bad of ['','%','_','*','K%','K_','K*','K,a','K)']) {
    assert.equal(recognitionNamePattern(bad), null, bad);
  }
  const project = readFileSync(new URL('../src/webnext/features/pipeline/components/recognition/useRecognitionSearch.ts', import.meta.url), 'utf8');
  assert.match(project, /const pattern = recognitionNamePattern\(settled\)/);
  assert.ok(project.includes(".ilike('name', pattern)"));
  const eligible = [fixture('a','company','Kwame Mensah'), fixture('b','mine','Yaa Mensah')];
  const coldFilter = (raw, owner) => {
    const threshold = recognitionNamePattern(raw);
    return eligible.filter(x => x.agent === owner && x.name.toLowerCase().includes(threshold.slice(1, -1).toLowerCase()));
  };
  assert.deepEqual(recognizeClients(coldFilter('Mens','company'),'Mens','company').map(x=>x.id),['a']);
});

test('a single literal letter adds a bounded surname or middle-name prefix', () => {
  assert.equal(recognitionSingleLetterWordPattern(' M '), '% M%');
  assert.equal(recognitionSingleLetterWordPattern('É'), '% É%');
  for (const bad of ['', '_', '%', 'M*', 'M,', 'Me', '0', 'A)']) assert.equal(recognitionSingleLetterWordPattern(bad), null, bad);
  const eligible = [fixture('a','company','Kwame Mensah'), fixture('b','mine','Yaa Mensah'), fixture('c','company','Abel Amankwah')];
  const seed = recognitionSingleLetterWordPattern('M').slice(1, -1).toLowerCase();
  const coldCandidates = eligible.filter((lead) => lead.name.toLowerCase().includes(seed));
  assert.deepEqual(recognizeClients(coldCandidates,'M','company').map((r) => r.id),['a']);
  const code=readFileSync(new URL('../src/webnext/features/pipeline/components/recognition/useRecognitionSearch.ts',import.meta.url),'utf8');
  assert.match(code,/wordPattern \? base\(\)\.ilike\('name', wordPattern\).*limit\(12\)\.abortSignal\(signal\)/);
});
