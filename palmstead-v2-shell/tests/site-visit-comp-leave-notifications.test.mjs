import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCompLeaveNotifications } from '../supabase/functions/_shared/siteVisitCompLeaveNotification.ts';

const receptionist = '00000000-0000-4000-8000-000000000001';
const manager = '00000000-0000-4000-8000-000000000002';
const anotherManager = '00000000-0000-4000-8000-000000000003';
const inactiveManager = '00000000-0000-4000-8000-000000000004';
const anotherStaff = '00000000-0000-4000-8000-000000000005';
const requestId = 'abcdabcd-0000-4000-8000-000000000006';
const path = 'https://palmstead-v2-shell.vercel.app/dashboard/site-visits/duties';
const people = [
  { id: receptionist, role: 'agent', active: true },
  { id: anotherManager, role: 'manager', active: true },
  { id: manager, role: 'manager', active: true },
  { id: inactiveManager, role: 'manager', active: false },
  { id: anotherStaff, role: 'agent', active: true },
];
const requested = {
  eventId: '9007199254740997',
  eventType: 'requested',
  requestStatus: 'pending',
  requestId,
  requesterId: receptionist,
  actorId: receptionist,
  evidenceBacked: true,
  leaveDate: '2028-02-29',
};
const approved = { ...requested, eventId: '9007199254740998', eventType: 'approved', requestStatus: 'approved', actorId: manager };

test('pending request prepares exactly one private reminder for each active management reviewer', () => {
  const rows = buildCompLeaveNotifications(requested, [...people, people[2]]);
  assert.deepEqual(rows.map((row) => row.recipientId), [manager, anotherManager]);
  for (const row of rows) {
    assert.equal(row.recipientRole, 'management');
    assert.equal(row.eventKey, 'site-visit-comp-leave:9007199254740997:requested');
    assert.equal(row.deduplicationKey, `${row.eventKey}:${row.recipientId}`);
    assert.equal(row.body, `Palmstead: A Site Visit leave request is ready for review. Sign in: ${path}`);
  }
  assert.deepEqual(buildCompLeaveNotifications(requested, [...people].reverse()), rows);
});

test('approved request prepares the date-confirmation SMS only for its owner after a different manager approves', () => {
  const [row, ...rest] = buildCompLeaveNotifications(approved, people);
  assert.equal(rest.length, 0);
  assert.equal(row.recipientId, receptionist);
  assert.equal(row.recipientRole, 'requester');
  assert.equal(row.deduplicationKey, `site-visit-comp-leave:9007199254740998:approved:${receptionist}`);
  assert.equal(row.body, `Congratulations! Your Site Visit leave is approved for 29 Feb 2028. Sign in: ${path}`);
  assert.deepEqual(buildCompLeaveNotifications({ ...approved, eventId: '9007199254740999' }, people).map((notice) => notice.recipientId), [receptionist]);
  assert.notEqual(buildCompLeaveNotifications({ ...approved, eventId: '9007199254740999' }, people)[0].eventKey, row.eventKey);
});

test('a management requester cannot receive or self-approve their own management notice', () => {
  const event = { ...requested, requesterId: manager, actorId: manager };
  assert.deepEqual(buildCompLeaveNotifications(event, people).map((row) => row.recipientId), [anotherManager]);
  assert.deepEqual(buildCompLeaveNotifications({ ...approved, requesterId: manager, actorId: manager }, people), []);
});

test('ignores legacy, cancelled, declined, superseded and invalid events and mismatched actors', () => {
  for (const event of [
    { ...requested, evidenceBacked: false },
    { ...requested, evidenceBacked: 'false' },
    { ...requested, eventType: 'cancelled', requestStatus: 'cancelled' },
    { ...requested, eventType: 'declined', requestStatus: 'declined' },
    { ...requested, requestStatus: 'approved' },
    { ...requested, actorId: manager },
    { ...requested, eventId: '9223372036854775808' },
    { ...requested, eventId: '01' },
    { ...requested, eventId: 9007199254740997 },
    { ...requested, requestId: 'not-a-request-id' },
    { ...approved, actorId: inactiveManager },
    { ...approved, actorId: anotherStaff },
    { ...approved, leaveDate: '2027-02-29' },
  ]) {
    assert.deepEqual(buildCompLeaveNotifications(event, people), [], JSON.stringify(event));
  }
  assert.deepEqual(buildCompLeaveNotifications(approved, people.map((person) => person.id === receptionist ? { ...person, active: false } : person)), []);
  assert.deepEqual(buildCompLeaveNotifications(requested, [...people, { id: manager, role: 'manager', active: false }]).map((row) => row.recipientId), [anotherManager]);
  assert.deepEqual(buildCompLeaveNotifications(approved, people.map((person) => person.id === receptionist ? { ...person, role: 'customer' } : person)), []);
});

test('contains no reasons, names, recipient numbers, IDs or share tokens; each message fits one GSM SMS', () => {
  const extra = { name: 'CONFIDENTIAL NAME', phone: '+233200001111', reason: 'CONFIDENTIAL REASON', client: 'CONFIDENTIAL CLIENT', token: 'CONFIDENTIAL TOKEN' };
  const exaggerated = people.map((p) => ({ ...p, ...extra }));
  for (const notice of [
    ...buildCompLeaveNotifications({ ...requested, ...extra }, exaggerated),
    ...buildCompLeaveNotifications({ ...approved, ...extra }, exaggerated),
  ]) {
    assert.ok(notice.body.length <= 160);
    assert.match(notice.body, /^[A-Za-z0-9!:/. -]+$/);
    assert.equal(notice.body.includes('CONFIDENTIAL'), false);
    assert.equal(notice.body.includes(extra.phone), false);
    assert.equal(notice.body.includes(notice.requestId), false);
    assert.equal(notice.body.includes(notice.recipientId), false);
  }
});
