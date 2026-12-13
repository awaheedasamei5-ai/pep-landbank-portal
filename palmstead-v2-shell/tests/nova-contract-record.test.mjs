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
