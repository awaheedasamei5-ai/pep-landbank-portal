import assert from "node:assert/strict";
import test from "node:test";
import { eligibleCompLeaveBalance } from "../src/webnext/features/site-visits/lib/compLeaveEligibility.ts";
const balance = (...dates) => eligibleCompLeaveBalance(dates.map(duty_date=>({duty_date})));
test("only distinct dates contribute and each available leave day must include a weekend", ()=>{
  assert.deepEqual(balance("2026-12-04","2026-12-04","2026-12-05"),{dates:2,weekends:1,days:1});
  assert.equal(balance("2026-12-04","2026-12-25").days,0);
  assert.equal(balance("2026-12-05","2026-12-06").days,1);
  assert.equal(balance("2026-12-04","2026-12-25","2026-12-28","2026-12-05").days,1);
  assert.equal(balance("2026-12-04","2026-12-25","2026-12-05","2026-12-06").days,2);
});
