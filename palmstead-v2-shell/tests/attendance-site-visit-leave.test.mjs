import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  attendanceLeaveDates, attendanceMonthBounds, buildMonthCells, ghanaDateKey, listOwnAttendanceLeave, summarizeAttendanceMonth,
} from '../src/webnext/features/attendance/lib/attendanceLeave.ts';

const staffA = '00000000-0000-4000-8000-000000000001';
const staffB = '00000000-0000-4000-8000-000000000002';

function makeClient({ user = { id: staffA, phone: '+233000000000' }, denied = false, noSession = false, invalidToken = false } = {}) {
  const calls = [];
  const source = [
    { manager_id: staffA, status: 'approved', leave_date: '2026-12-01' },
    { manager_id: staffA, status: 'approved', leave_date: '2026-12-31' },
    { manager_id: staffA, status: 'approved', leave_date: '2027-01-01' },
    { manager_id: staffA, status: 'pending', leave_date: '2026-12-03' },
    { manager_id: staffA, status: 'cancelled', leave_date: '2026-12-04' },
    { manager_id: staffB, status: 'approved', leave_date: '2026-12-03' },
  ];
  const profiles = [
    { id: staffA, agent_key: 'a', active: true },
    { id: staffB, agent_key: 'b', active: true },
  ];
  const regular = [
    { agent_key: 'a', status: 'pending', dates: ['2026-12-01', '2026-12-02'] },
    { agent_key: 'a', status: 'declined', dates: ['2026-12-08'] },
    { agent_key: 'b', status: 'approved', dates: ['2026-12-09'] },
  ];
  function builder(table) {
    const filters = [];
    let columns = [];
    const rows = table === 'profiles' ? profiles : table === 'leave_requests' ? regular : source;
    const read = () => denied && table !== 'profiles'
      ? { data: null, error: new Error('This source is unavailable') }
      : { error: null, data: rows.filter((row) => filters.every((filter) => filter(row))).map((row) => Object.fromEntries(columns.map((column) => [column, row[column]]))) };
    return {
      select(column) { calls.push([table, 'select', column]); columns = column.split(','); return this; },
      eq(column, value) { calls.push([table, 'eq', column, value]); filters.push((row) => row[column] === value); return this; },
      in(column, values) { calls.push([table, 'in', column, values]); filters.push((row) => values.includes(row[column])); return this; },
      range(from, to) { calls.push([table, 'range', from, to]); return this; },
      gte(column, value) { calls.push([table, 'gte', column, value]); filters.push((row) => row[column] >= value); return this; },
      lte(column, value) { calls.push([table, 'lte', column, value]); filters.push((row) => row[column] <= value); return this; },
      setHeader(key, value) { calls.push([table, 'setHeader', key, value]); return this; },
      maybeSingle() { const { data, error } = read(); return Promise.resolve({ data: data?.[0] ?? null, error }); },
      then(resolve, reject) { return Promise.resolve(read()).then(resolve, reject); },
    };
  }
  return {
    calls,
    client: {
      auth: {
        getSession() {
          calls.push(['getSession']);
          return Promise.resolve({ data: { session: noSession ? null : { access_token: 'fixture-token' } }, error: null });
        },
        getUser(token) {
          calls.push(['getUser', token]);
          return Promise.resolve({ data: { user: invalidToken ? null : user }, error: invalidToken ? new Error('expired') : null });
        },
      },
      from(table) { calls.push(['from', table]); return builder(table); },
    },
  };
}

test('Ghana day has a single cutoff independent of the browser timezone; month bounds include leap and year end', () => {
  assert.equal(ghanaDateKey(new Date('2026-12-31T23:59:59Z')), '2026-12-31');
  assert.equal(ghanaDateKey(new Date('2027-01-01T00:00:00Z')), '2027-01-01');
  assert.deepEqual(attendanceMonthBounds('2026-12'), { start: '2026-12-01', end: '2026-12-31' });
  assert.deepEqual(attendanceMonthBounds('2028-02'), { start: '2028-02-01', end: '2028-02-29' });
  assert.throws(() => attendanceMonthBounds('2026-13'), /Invalid/);
});

test('requests only dates for the verified staff member, including phone-only and Management logins', async () => {
  const { client, calls } = makeClient({ user: { id: staffA, phone: '+233000000000', role: 'manager' } });
  assert.deepEqual([...(await listOwnAttendanceLeave(client, '2026-12', 'a'))].sort(), ['2026-12-01', '2026-12-02', '2026-12-31']);
  assert.deepEqual(calls, [
    ['getSession'], ['getUser', 'fixture-token'], ['from', 'profiles'],
    ['profiles', 'select', 'agent_key'], ['profiles', 'eq', 'id', staffA],
    ['profiles', 'eq', 'agent_key', 'a'], ['profiles', 'eq', 'active', true],
    ['profiles', 'setHeader', 'Authorization', 'Bearer fixture-token'],
    ['from', 'leave_requests'], ['leave_requests', 'select', 'status,dates'],
    ['leave_requests', 'eq', 'agent_key', 'a'],
    ['leave_requests', 'range', 0, 999],
    ['leave_requests', 'setHeader', 'Authorization', 'Bearer fixture-token'],
    ['from', 'site_visit_comp_leave_requests'], ['site_visit_comp_leave_requests', 'select', 'leave_date'],
    ['site_visit_comp_leave_requests', 'eq', 'manager_id', staffA], ['site_visit_comp_leave_requests', 'eq', 'status', 'approved'],
    ['site_visit_comp_leave_requests', 'gte', 'leave_date', '2026-12-01'],
    ['site_visit_comp_leave_requests', 'lte', 'leave_date', '2026-12-31'],
    ['site_visit_comp_leave_requests', 'setHeader', 'Authorization', 'Bearer fixture-token'],
  ]);
  const other = makeClient({ user: { id: staffB, email: 'staff-b@example.test' } });
  assert.deepEqual([...(await listOwnAttendanceLeave(other.client, '2026-12', 'b'))].sort(), ['2026-12-03', '2026-12-09']);
});

test('rejects account mismatch, invalid session and read failure instead of pretending there is no leave', async () => {
  for (const [fixture, key] of [[makeClient(), 'b'], [makeClient({ noSession: true }), 'a'], [makeClient({ invalidToken: true }), 'a']]) {
    await assert.rejects(() => listOwnAttendanceLeave(fixture.client, '2026-12', key), /verify your attendance account/);
    assert.equal(fixture.calls.some(([call, table]) => call === 'from' && table !== 'profiles'), false);
  }
  const denied = makeClient({ denied: true });
  await assert.rejects(() => listOwnAttendanceLeave(denied.client, '2026-12', 'a'), /verify your regular leave/);
  assert.deepEqual(await listOwnAttendanceLeave(makeClient().client, '2026-10', 'a'), new Set());
});

test('combines both leave types without double-counting and keeps the existing ordinary pending rule', () => {
  const days = attendanceLeaveDates([
    { agentKey: 'a', status: 'approved', dates: ['2026-11-30', '2026-12-01'] },
    { agentKey: 'a', status: 'pending', dates: ['2026-12-04'] },
    { agentKey: 'a', status: 'rejected', dates: ['2026-12-05'] },
    { agentKey: 'b', status: 'approved', dates: ['2026-12-07'] },
  ], ['2026-12-01', '2026-12-02', '2026-12-02', '2027-01-01'], 'a', '2026-12');
  assert.deepEqual([...days].sort(), ['2026-12-01', '2026-12-02', '2026-12-04']);
});

test('the attendance month dashboard renders its calendar and absence totals only for successful reads', () => {
  const hook = readFileSync(new URL('../src/webnext/features/attendance/hooks/useAttendanceMonth.ts', import.meta.url), 'utf8');
  const screen = readFileSync(new URL('../src/webnext/features/attendance/screens/AttendanceScreen.tsx', import.meta.url), 'utf8');
  assert.match(hook, /\[policy, records, leave\].every\(\(query\) => query.isSuccess\)/);
  assert.match(hook, /ready \? summarizeAttendanceMonth\(cells\) : null/);
  assert.match(screen, /\{stats \? \([\s\S]*AttendanceMonthCard[\s\S]*AttendanceCalendar[\s\S]*readState === 'error'/);
  assert.match(screen, /No absence totals are shown/);
});

test('an actual approved Site Visit leave day is on-leave rather than an absence; approval does not shift ordinary calendar dates', () => {
  const begin = new Date('2026-12-01T00:00:00Z');
  const record = { workDate: '2026-12-01', signInAt: '2026-12-01T08:55:00Z' };
  const oldCalendar = buildMonthCells(begin, '2026-12-02', null, [record], new Set());
  const newCalendar = buildMonthCells(begin, '2026-12-02', null, [record], new Set(['2026-12-02']));
  assert.equal(newCalendar[1].isOnLeave, true);
  assert.equal(newCalendar[1].date, '2026-12-02');
  assert.equal(newCalendar[2].isFuture, true);
  const before = summarizeAttendanceMonth(oldCalendar);
  const after = summarizeAttendanceMonth(newCalendar);
  assert.deepEqual([before.absences, before.attendanceRate, before.leaveDaysCount], [1, 50, 0]);
  assert.deepEqual([after.absences, after.attendanceRate, after.leaveDaysCount], [0, 100, 1]);
});
