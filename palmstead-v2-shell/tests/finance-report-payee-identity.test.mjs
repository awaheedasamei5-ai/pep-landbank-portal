import assert from "node:assert/strict";
import test from "node:test";
import {payeeLabels,summarizeReportPayees} from "../src/app/(main)/dashboard/finance/_components/report-payee-identity.ts";
test("distinct payees with the same spelling do not merge in Payroll or Commission summaries",()=>{
  assert.deepEqual(summarizeReportPayees([
    {key:"staff-id-10000001",name:"Sam Example",amount:100},
    {key:"staff-id-10000002",name:"Sam Example",amount:200},
    {key:"staff-id-10000001",name:"Sam Example",amount:15},
  ]),[{label:"Sam Example [10000002]",amount:200},{label:"Sam Example [10000001]",amount:115}]);
});
test("a renamed payee still has one summary row, while unrelated people stay distinct",()=>{
  assert.deepEqual(summarizeReportPayees([
    {key:"payee-one",name:"Former name",amount:30},
    {key:"payee-two",name:"Other staff",amount:10},
    {key:"payee-one",name:"Updated name",amount:20},
  ]),[{label:"Updated name",amount:50},{label:"Other staff",amount:10}]);
});
test("overlapping short references are disambiguated, without changing stored names",()=>{
  const out=payeeLabels([{key:"prefix-a-same-tail",name:"Sam :: Fixture"},{key:"prefix-b-same-tail",name:"sam :: fixture"}]);
  assert.equal(out.get("prefix-a-same-tail"),"Sam :: Fixture [prefix-a-same-tail]");
  assert.equal(out.get("prefix-b-same-tail"),"sam :: fixture [prefix-b-same-tail]");
});
