import test from 'node:test';
import assert from 'node:assert/strict';
import { assertStandaloneCatalogContract } from '../src/webnext/features/contracts/lib/standaloneCatalogContract.ts';
import { resolveContractPayment } from '../src/webnext/features/contracts/lib/contractPaymentBasis.ts';

const agreedPrice=138750.3;
const payment=resolveContractPayment({agreedTotal:agreedPrice,basis:{kind:'manual',paidAmount:'12000.25',purpose:'partial'}});
const terms={standalonePlotSize:'100x100',isWalkIn:true,acres:0.4591,quantity:2,plan:'Full Payment',agreedPrice,payment};
test('new standalone sizes require verified acreage, exact cash price and explicit manual amount',()=>{
  assert.doesNotThrow(()=>assertStandaloneCatalogContract(terms));
  for(const bad of [{acres:undefined},{acres:Infinity},{quantity:1.5},{plan:'3 Months'},{agreedPrice:undefined},{agreedPrice:12.345},{payment:undefined},{payment:{...payment,totalPesewas:1}},{payment:{...payment,source:'approved-ledger'}}]){
    assert.throws(()=>assertStandaloneCatalogContract({...terms,...bad}),/standalone outright contract/);
  }
});
test('new standalone size is rejected on linked or custom contracts; legacy calls are unchanged',()=>{
  for(const bad of [{isWalkIn:false},{hasCustomTemplate:true},{hasLinkedRequest:true}]) assert.throws(()=>assertStandaloneCatalogContract({...terms,...bad}));
  assert.doesNotThrow(()=>assertStandaloneCatalogContract({quantity:1,plan:'6 Months'}));
});
