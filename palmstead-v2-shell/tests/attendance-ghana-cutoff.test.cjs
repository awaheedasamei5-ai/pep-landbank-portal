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
