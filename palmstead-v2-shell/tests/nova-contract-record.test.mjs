import {test} from 'node:test';
import assert from 'node:assert/strict';
import { novaRoyalClauses, readNovaRoyalLandRecord } from '../src/webnext/features/contracts/lib/novaRoyalLegal.ts';
import { validateGroupPurchase, groupRepresentative } from '../src/webnext/features/contracts/lib/contractGroupPurchase.ts';

const record={lessor:'Test Estate Family',representative:'Test Lessor Representative',title:'TEST.TITLE',deed:'TEST.DEED',lodgment:'TEST.LODGMENT'};
const members=[{name:'Ada Test',ghanaCard:'GHA-200000001-0'},{name:'Francis Test',ghanaCard:'GHA-200000002-0'}];
const group={groups:[{plot:'qa-1',address:'P.O. Box 4',members}],representative:members[0].ghanaCard,authorityConfirmed:true,totalAcres:'0.22',agreedPrice:'1234.56',contactPhone:'',contactEmail:''};
test('Nova derives clauses only from a complete, distinct estate record',()=>{
 const single=novaRoyalClauses(record);
 assert.match(single.contractPreamble,/40.21 acres/);
 assert.match(single.contractPreamble,/TEST\.TITLE/);
 assert.match(single.contractPreamble,/TEST\.DEED/);
 assert.match(single.contractPreamble,/TEST\.LODGMENT/);
 assert.doesNotMatch(single.contractPreamble,/Royal Palm|\{TITLE\}|0\.96/);
 assert.doesNotMatch(single.contractPreamble,/plots listed in the Schedule/);
 assert.match(novaRoyalClauses(record,true).contractPreamble,/plots listed in the Schedule/);
 assert.throws(()=>readNovaRoyalLandRecord({...record,title:record.deed}));
 assert.throws(()=>readNovaRoyalLandRecord({...record,lodgment:''}));
});
test('Joint purchasers use one plot and pricing and authority are not inferred',()=>{
 const made=validateGroupPurchase(group);
 assert.equal(made.groups.length,1);
 assert.deepEqual(made.groups[0].members,members);
 assert.equal(made.agreedPrice,1234.56);
 assert.equal(made.totalAcres,.22);
 assert.equal(groupRepresentative(made).name,'Ada Test');
 for(const input of [
  {...group,authorityConfirmed:false},
  {...group,totalAcres:'40.22'},
  {...group,agreedPrice:'1e3'},
  {...group,agreedPrice:'12.234'},
  {...group,representative:'none'},
  {...group,groups:[group.groups[0],group.groups[0]]},
  {...group,groups:[{...group.groups[0],members:[members[0],members[0]]}]},
 ]) assert.throws(()=>validateGroupPurchase(input));
});
test('Nova Royale legal text names the estate and association, and never reuses a prior plan',()=>{
 const confirmed=validateGroupPurchase({...group,surveyPlanNumber:' y1902 '});
 assert.equal(confirmed.surveyPlanNumber,'Y1902');
 const legal=novaRoyalClauses(record,true,confirmed.surveyPlanNumber);
 assert.match(legal.contractPreamble,/Nova Royale Enclave/);
 assert.match(legal.contractPreamble,/Survey Plotted Plan No\. Y1902\./);
 assert.match(legal.contractTerms,/join the Nova Royale Property Owners Association/);
 assert.match(legal.contractPreamble,/consent of the Head lessors to lease its unexpired interest/);
 assert.doesNotMatch(legal.contractPreamble,/Head lessors to assign/);
 const covenant=legal.contractTerms.split('2.2.10 ')[1].split('2.2.11 ')[0];
 assert.match(covenant,/claims and expenses which may be suffered or incurred by the Vendor or their successors in title/);
 assert.doesNotMatch(covenant,/incurred by the Purchasers/);
 const individual = novaRoyalClauses(record).contractTerms.split('2.2.10 ')[1].split('2.2.11 ')[0];
 assert.match(individual,/indemnify and keep the Vendor and his successors in title fully indemnified/);
 assert.match(individual,/claims and expenses which may be suffered or incurred by the Purchaser or their successors in title/);
 assert.doesNotMatch(individual,/suffered or incurred by the Vendor/);
 assert.doesNotMatch(novaRoyalClauses(record,true).contractPreamble,/Y1902/);
 assert.throws(()=>validateGroupPurchase({...group,surveyPlanNumber:'Y1902 annexed'}));
 assert.throws(()=>novaRoyalClauses(record,true,'Y1902 annexed'));
});

test('individual Nova contracts use a document-only Plot ID or a blank line; group schedule remains unchanged',()=>{
 const print = (plotId) => novaRoyalClauses(record,false,'',undefined,plotId).contractPreamble;
 assert.match(print(' NR-A/014 '),/more or less, Plot ID: NR-A\/014, situated within Nova Royale Enclave/);
 assert.match(print(''),/more or less, Plot ID: _+, situated within Nova Royale Enclave/);
 for (const invalid of ['NR-\n014','<svg>','a'.repeat(49)]) assert.throws(()=>print(invalid),/valid Plot ID/);
 const groupPreamble=novaRoyalClauses(record,true,'',undefined,'NR-A/014').contractPreamble;
 assert.doesNotMatch(groupPreamble,/Plot ID:|NR-A/);
 assert.match(groupPreamble,/plots listed in the Schedule/);
});
