import assert from "node:assert/strict";
import test from "node:test";
import {parseHomeSatisfaction} from "../src/lib/palmstead/home-satisfaction.ts";
const base={format:1,scope:"mine",from:"2026-09-08",through:"2026-12-06"};
test("real zero percent is different from no ratings",()=>{
  const zero=parseHomeSatisfaction({...base,state:"rated",responses:6,average:2,positivePercent:0},false);
  const none=parseHomeSatisfaction({...base,state:"empty",responses:0,average:null,positivePercent:null},false);
  assert.equal(zero.state,"rated"); assert.equal(zero.positivePercent,0);
  assert.equal(none.state,"empty"); assert.equal(none.positivePercent,null);
});
test("small samples have no exact count, average or meter",()=>{
  const low={...base,state:"insufficient",responses:null,average:null,positivePercent:null};
  assert.equal(parseHomeSatisfaction(low,false).average,null);
  for(const invalid of [{...low,responses:3},{...low,average:4},{...low,positivePercent:90}]){
    assert.throws(()=>parseHomeSatisfaction(invalid,false),/could not verify/i);
  }
});
test("bad date, scope and unexpected scores fail closed",()=>{
  const rated={...base,state:"rated",responses:5,average:4,positivePercent:80};
  for(const invalid of [{...rated,scope:"company"},{...rated,average:6},{...rated,positivePercent:101},
    {...rated,through:"2026-12-07"},{...rated,responses:4}]){
    assert.throws(()=>parseHomeSatisfaction(invalid,false),/could not verify/i);
  }
  assert.equal(parseHomeSatisfaction({...rated,scope:"company"},true).scope,"company");
});
