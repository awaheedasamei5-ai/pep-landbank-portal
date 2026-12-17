import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visitAttendanceSnapshot, visitAttendanceTiming } from '../src/webnext/features/site-visits/lib/visitAttendanceTiming.ts';
const base = {id:'visit',agentKey:'a',visitDate:'2026-12-17',visitTime:'Thursday 3:00 pm'};
const at = (value) => Date.parse(value+'Z');

test('visit attendance follows Ghana day, and no-show follows verified slot', () => {
  assert.deepEqual(visitAttendanceTiming(base,at('2026-12-16T23:59:59')), {canAttend:false,canNoShow:false,timed:true});
  assert.deepEqual(visitAttendanceTiming(base,at('2026-12-17T00:00:00')), {canAttend:true,canNoShow:false,timed:true});
  assert.equal(visitAttendanceTiming(base,at('2026-12-17T14:59:59')).canNoShow,false);
  assert.equal(visitAttendanceTiming(base,at('2026-12-17T15:00:00')).canNoShow,true);
  assert.equal(visitAttendanceTiming({...base,visitTime:'15:00:35'},at('2026-12-17T15:00:34')).canNoShow,false);
  assert.equal(visitAttendanceTiming({...base,visitTime:'15:00:35'},at('2026-12-17T15:00:35')).canNoShow,true);
});

test('untimed visits permit arrival on the day, no-show only after the day', () => {
  for (const visitTime of [null,'','Unconfirmed','24:00']) {
    const visit={...base,visitTime};
    assert.deepEqual(visitAttendanceTiming(visit,at('2026-12-17T23:59:59')), {canAttend:true,canNoShow:false,timed:false});
    assert.equal(visitAttendanceTiming(visit,at('2026-12-18T00:00:00')).canNoShow,true);
  }
  for(const visit of [null,{...base,visitDate:'2026-02-30'},{...base,deletedAt:'2026-12-17'}]){
    assert.deepEqual(visitAttendanceTiming(visit,at('2026-12-18T00:00:00')), {canAttend:false,canNoShow:false,timed:false});
  }
});

test('selection snapshot invalidates reschedules, reassignment and competing outcomes', () => {
  const baseline=visitAttendanceSnapshot(base);
  assert.equal(visitAttendanceSnapshot({...base,visitTime:'15:00:00'}),baseline);
  for (const revised of [{visitTime:'09:00am'},{visitDate:'2026-12-18'},{deletedAt:'2026-12-17'},{attended:false},{agentKey:'b'}])
    assert.notEqual(visitAttendanceSnapshot({...base,...revised}),baseline);
});
