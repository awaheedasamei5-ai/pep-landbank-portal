import assert from 'node:assert/strict';
import {test} from 'node:test';
import {leavePlanningDay,leaveRequestInitialPeriod,scheduledLeaveSubmission} from '../src/webnext/features/leave/lib/leavePlanningDates.ts';

test('ordinary Leave fallback uses Ghana month and year on both sides of midnight',()=>{
 for(const [instant,day,year,month] of [
  ['2026-12-31T23:59:59Z','2026-12-31',2026,11],['2027-01-01T00:00:00Z','2027-01-01',2027,0],
  ['2027-01-01T10:00:00Z','2027-01-01',2027,0],['2027-02-28T23:59:59Z','2027-02-28',2027,1],
  ['2027-03-01T00:00:00Z','2027-03-01',2027,2],
 ]) {
  const date=leavePlanningDay(new Date(instant));
  assert.equal(date,day);assert.deepEqual(leaveRequestInitialPeriod(null,null,date),{year,month});
 }
});
test('explicit planner components survive and malformed parameters fall back independently',()=>{
 const day='2027-01-01';
 assert.deepEqual(leaveRequestInitialPeriod('2026','11',day),{year:2026,month:11});
 assert.deepEqual(leaveRequestInitialPeriod('2028','02',day),{year:2028,month:2});
 for(const year of ['',null,'NaN','0000','abc','2027.0']) assert.deepEqual(leaveRequestInitialPeriod(year,'5',day),{year:2027,month:5});
 for(const month of ['',null,' ','-1','12','3.5','abc']) assert.deepEqual(leaveRequestInitialPeriod('2028',month,day),{year:2028,month:0});
});
test('the seven-day submission mark uses the same Ghana day across New Year',()=>{
 const dates=['2027-01-08'];
 assert.deepEqual(scheduledLeaveSubmission(dates,'2026-12-31'),{target:'2027-01-01',state:'scheduled'});
 assert.deepEqual(scheduledLeaveSubmission(dates,'2027-01-01'),{target:'2027-01-01',state:'due'});
});
