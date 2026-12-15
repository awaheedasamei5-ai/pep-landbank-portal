import assert from 'node:assert/strict';
import test from 'node:test';
import {nextVisitSlotMs} from '../src/webnext/features/site-visits/lib/nextVisitSlot.ts';

test('booked slots use Ghana time regardless of handset zone',()=>{
  assert.equal(nextVisitSlotMs('2027-01-01','14:00:00'),Date.parse('2027-01-01T14:00:00Z'));
  assert.equal(nextVisitSlotMs('2027-01-01','14:00'),Date.parse('2027-01-01T14:00:00Z'));
});
test('missing and invalid times are not assigned a substitute appointment',()=>{
  for(const t of [null,'','24:00','09:60','9am','09:00Z']) assert.ok(Number.isNaN(nextVisitSlotMs('2027-01-01',t)));
  assert.ok(Number.isNaN(nextVisitSlotMs('2027-02-30','09:00')));
});

test('booking-form clock labels participate in next-visit sorting',()=>{
  assert.equal(nextVisitSlotMs('2026-12-20','Sunday 12:00pm'),Date.parse('2026-12-20T12:00:00Z'));
  assert.equal(nextVisitSlotMs('2026-12-16','Wednesday 9:00am'),Date.parse('2026-12-16T09:00:00Z'));
  assert.equal(nextVisitSlotMs('2026-12-16','Wednesday 12:15am'),Date.parse('2026-12-16T00:15:00Z'));
});
