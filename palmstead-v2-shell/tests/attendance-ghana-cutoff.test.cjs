const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const root='src/webnext/features/attendance/';
function load(file,deps={}){
  const exports={};
  const script=ts.transpile(readFileSync(root+file,'utf8'),{
    jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,
  });
  runInNewContext(script,{exports,require:id=>deps[id],Date,Intl});
  return exports;
}

const geo=load('lib/attendanceGeo.ts');
const timing=load('lib/attendanceTiming.ts',{'./attendanceGeo':geo});
const policy={workStartTime:'08:00',graceMinutes:5};
test('Ghana cutoff and grace minute do not depend on the device clock zone',()=>{
  assert.equal(geo.computeLateness(new Date('2026-12-18T08:04:00Z'),policy),false);
  assert.equal(geo.computeLateness(new Date('2026-12-18T08:05:59Z'),policy),false);
  assert.equal(geo.computeLateness(new Date('2026-12-18T08:06:00Z'),policy),true);
  assert.equal(geo.formatAttendanceClock(new Date('2027-01-01T00:00:00Z')),'00:00');
  assert.equal(geo.computeLateness(new Date('bad'),policy),false);
  assert.equal(geo.computeLateness(new Date('2026-12-18T09:00:00Z'),null),false);
});

test('the actual check-in header shows the Ghana date and clock across midnight',()=>{
  const node=(type,props)=>({type,...props});
  const {AttendanceHeader}=load('components/AttendanceHeader.tsx',{
    'react/jsx-runtime':{jsx:node,jsxs:node},'lucide-react':{ArrowLeft:'Icon'},'../lib/attendanceGeo':geo,
  });
  const texts=v=>typeof v==='string'?[v]:Array.isArray(v)?v.flatMap(texts):v&&typeof v==='object'?texts(v.children):[];
  const before=texts(AttendanceHeader({currentTime:new Date('2026-12-31T23:59:00Z'),onBack:()=>{}})).join(' ');
  const after=texts(AttendanceHeader({currentTime:new Date('2027-01-01T00:00:00Z'),onBack:()=>{}})).join(' ');
  assert.match(before,/31 DEC.*Ghana time.*23:59/);
  assert.match(after,/1 JAN.*Ghana time.*00:00/);
});

test('Management’s suggested notes count Ghana-late punches, not the browser hour',()=>{
  const {detectAttendancePatterns}=load('lib/attendanceRosterLogic.ts',{'./attendanceGeo':geo});
  const rows=[15,16,17].map(day=>({staffKey:'fixture',workDate:`2026-12-${day}`,signInAt:`2026-12-${day}T08:06:00Z`}));
  const result=detectAttendancePatterns(rows,[],policy);
  assert.equal(result.length,1);
  assert.match(result[0].reason,/Late sign-in 3 of the last 3/);
  assert.equal(detectAttendancePatterns(rows.map(row=>({...row,signInAt:row.signInAt.replace('08:06','08:05')})),[],policy).length,0);
});

const jsx = (type, props) => ({ type, ...props });
const jsxRuntime = { jsx, jsxs: jsx };
const ui = new Proxy({}, { get: (_, name) => name });
function renderedText(root) {
  if (Array.isArray(root)) return root.map(renderedText).join('');
  if (root && typeof root === 'object') return renderedText(root.children);
  return typeof root === 'string' || typeof root === 'number' ? String(root) : '';
}

test('Staff summary shows Ghana check-in and checkout while preserving elapsed duration', () => {
  const today = { signInAt: '2026-12-18T08:05:29Z', signOutAt: '2026-12-18T17:06:05Z' };
  const { AttendanceScreen } = load('screens/AttendanceScreen.tsx', new Proxy({
    'react/jsx-runtime': jsxRuntime,
    'react': { useState: () => [false] },
    '../hooks/useAttendance': { useAttendance: () => ({ today }) },
    '../hooks/useAttendanceMonth': { useAttendanceMonth: () => ({ monthStart: new Date('2026-12-18'), cells: [] }) },
    '../hooks/useAttendanceComparison': { useAttendanceComparison: () => ({}) },
    '../../../auth/useSessionStore': { useSessionStore: () => false },
    '../lib/attendanceGeo': geo,
  }, { get: (deps, id) => deps[id] ?? ui }));
  assert.match(renderedText(AttendanceScreen()), /In 08:05 · Out 17:06 \(Ghana time\) · 9h 01m/);
  today.signOutAt = null;
  const active = renderedText(AttendanceScreen());
  assert.match(active, /In 08:05 \(Ghana time\)/);
  assert.doesNotMatch(active, /· Out/);
  today.signInAt = null;
  assert.doesNotMatch(renderedText(AttendanceScreen()), /Ghana time/);
});

test('Management Team today shows Ghana punches and retains missing-time and late labels', () => {
  const leave = load('lib/siteVisitAttendanceLeave.ts');
  const { TeamTodayCard } = load('components/TeamTodayCard.tsx', new Proxy({
    'react/jsx-runtime': jsxRuntime,
    '../lib/siteVisitAttendanceLeave': leave,
    '../lib/attendanceGeo': geo,
    '../lib/attendanceTiming': timing,
  }, { get: (deps, id) => deps[id] ?? ui }));
  const team = renderedText(TeamTodayCard({
    approvedLeave: [], isLoading: false,
    records: [
      { id: '1', workDate: '2026-12-18', staffKey: 'fixture', signInAt: '2026-12-18T00:00:02Z', signOutAt: '2026-12-18T17:06:05Z', lateReason: 'Fixture reason' },
      { id: '2', workDate: '2026-12-18', staffKey: 'other', signInAt: null, signOutAt: null },
    ],
  }));
  assert.match(team, /Team todayGhana time/);
  assert.match(team, /00:00 — 17:06 · Timing not verified/);
  assert.match(team, /Recorded late reason: Fixture reason/);
  assert.match(team, /Not signed in--:--/);
});
