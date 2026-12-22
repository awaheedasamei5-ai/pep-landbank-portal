import test from 'node:test';
import assert from 'node:assert/strict';
import { applyContractClauseOverrides, listContractClauseOptions } from '../src/webnext/features/contracts/lib/contractClauseOverrides.ts';
import { novaRoyalClauses, novaRoyalClauseTemplate } from '../src/webnext/features/contracts/lib/novaRoyalLegal.ts';

const record={lessor:'Test Estate Family',representative:'Test Lessor Representative',title:'TEST.TITLE',deed:'TEST.DEED',lodgment:'TEST.LODGMENT'};
test('contract clause keys identify repeated letters independently and do not change across Nova purchase modes',()=>{
 const single=listContractClauseOptions(novaRoyalClauseTemplate());
 const group=listContractClauseOptions(novaRoyalClauseTemplate(true));
 assert.deepEqual(single.map(x=>x.id),group.map(x=>x.id));
 const repeated=single.filter(x=>x.marker==='a.');
 assert.equal(repeated.length,3);
 assert.equal(new Set(repeated.map(x=>x.id)).size,3);
 const changed=applyContractClauseOverrides(novaRoyalClauseTemplate(),{[repeated[1].id]:'A client-specific refund condition.'});
 assert.match(changed.contractTerms,/3\.2 A Refund[^\n]*\n\na\. A client-specific refund condition\./);
 assert.ok(changed.contractTerms.includes('a. '+repeated[0].text));
 assert.ok(changed.contractTerms.includes('a. '+repeated[2].text));
});

test('a per-client override keeps the default contract, clause marker, and distinct Nova records unchanged',()=>{
 const base=novaRoyalClauseTemplate();
 const match=listContractClauseOptions(base).find(x=>x.marker==='2.2.10');
 const edited=applyContractClauseOverrides(base,{[match.id]:match.text.replace('future breach','material breach')});
 assert.equal(novaRoyalClauses(record).contractTerms,base.contractTerms);
 assert.match(novaRoyalClauses(record,false,'QA-01',edited).contractTerms,/2\.2\.10 The Purchaser .*incurred by the Purchaser .*material breach/);
 assert.match(novaRoyalClauses(record,false,'QA-01',edited).contractPreamble,/consent of the Head lessors to lease/);
 assert.match(novaRoyalClauses(record,false,'QA-01',edited).contractPreamble,/TEST\.DEED.*TEST\.LODGMENT.*QA-01/);
 assert.doesNotMatch(novaRoyalClauses(record).contractTerms,/material breach/);
 assert.equal(applyContractClauseOverrides(base,{}),base);
});

test('clause edits reject arbitrary keys, blank bodies, and missing or inserted field placeholders',()=>{
 const base=novaRoyalClauseTemplate(true);
 const iv=listContractClauseOptions(base).find(x=>x.marker==='iv.');
 const edited=applyContractClauseOverrides(base,{[iv.id]:iv.text+' This is a fictional review amendment.'});
 assert.match(novaRoyalClauses(record,true,'QA-01',edited).contractPreamble,/QA-01\. This is a fictional review amendment/);
 assert.throws(()=>applyContractClauseOverrides(base,{[iv.id]:iv.text.replace('{DEED}','X')}),/placeholders/);
 assert.throws(()=>applyContractClauseOverrides(base,{[iv.id]:iv.text+' {ADDED}'}),/placeholders/);
 assert.throws(()=>applyContractClauseOverrides(base,{[iv.id]:' '}),/needs wording/);
 assert.throws(()=>applyContractClauseOverrides(base,{obsolete:'Edit'}),/selected template/);
});

test('a Nova preamble edit keeps the individual Plot ID position',()=>{
 const base=novaRoyalClauseTemplate();
 const clause=listContractClauseOptions(base).find(x=>x.marker==='i.');
 const edited=applyContractClauseOverrides(base,{[clause.id]:clause.text.replace('approximate area','approximate area on the site plan')});
 assert.match(novaRoyalClauses(record,false,'',edited,'NR-QA/4').contractPreamble,
   /more or less, Plot ID: NR-QA\/4, situated within Nova Royale Enclave/);
 assert.throws(()=>applyContractClauseOverrides(base,{[clause.id]:clause.text.replace('{PLOT_REFERENCES}','')}),/placeholders/);
});
