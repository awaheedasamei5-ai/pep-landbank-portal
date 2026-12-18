const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {runInNewContext}=require('node:vm');
const {test}=require('node:test');
const ts=require('typescript');

const root='src/webnext/features/attendance/';
const js=s=>ts.transpile(s,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX});
function load(file, deps={}) {
  const exports={};
  runInNewContext(js(readFileSync(root+file,'utf8')),{exports,require:id=>deps[id],Date,Intl});
  return exports;
}
const geo=load('lib/attendanceGeo.ts');
const {attendanceTiming}=load('lib/attendanceTiming.ts',{'./attendanceGeo':geo});
const leave=load('lib/siteVisitAttendanceLeave.ts');
const policy={effective_from:'2026-12-01',work_start_time:'08:00:00',grace_minutes:5,work_days:[1,2,3,4,5]};
const futurePolicy={...policy,effective_from:'2026-12-19',work_start_time:'09:00'};
const history=[futurePolicy,policy];
const day='2026-12-18';
const normalized=v=>JSON.parse(JSON.stringify(v));
const punch=(time)=>`${day}T${time}Z`;
const assess=(time)=>normalized(attendanceTiming(day,punch(time),history));

test('historical Ghana timing uses the effective cutoff and ignores retained reason',()=>{
  assert.deepEqual(assess('08:00:00'),{status:'onTime',minutes:0});
  assert.deepEqual(assess('08:05:59'),{status:'onTime',minutes:0});
  assert.deepEqual(assess('08:30:00'),{status:'late',minutes:25});
  assert.equal(attendanceTiming(day,day+'T21:30:00+13:00',history).minutes,25);
  assert.equal(attendanceTiming('2026-12-21','2026-12-21T09:06:00Z',history).minutes,1);
});

test('unverified history and unscheduled check-ins do not appear as on time or late',()=>{
  for(const policies of [[],[futurePolicy],[{...policy,work_days:null}],[policy,{...policy,work_start_time:'09:00'}]]){
    assert.equal(attendanceTiming(day,punch('08:30:00'),policies).status,'unknown');
  }
  assert.equal(attendanceTiming(day,punch('08:30:00'),[policy,{...policy}]).status,'late');
  assert.equal(attendanceTiming(day,punch('08:30:00'),[{...policy,work_days:[6]}]).status,'notScheduled');
  assert.equal(attendanceTiming(day,null,history).status,'notRecorded');
  assert.equal(attendanceTiming(day,day+'T08:30:00',history).status,'unknown');
  assert.equal(attendanceTiming(day,'2026-12-17T23:59:00Z',history).status,'unknown');
});

test('month cells use verified timing while approved leave and existing absence logic stay distinct',()=>{
  const source=readFileSync(root+'hooks/useAttendanceMonth.ts','utf8');
  const start=source.indexOf('function buildMonthCells('), end=source.indexOf('// Staff-facing month view',start);
  const build=runInNewContext(js(source.slice(start,end)+'\nbuildMonthCells'),{
    Date,Set,Map, attendanceTiming,isConfiguredWorkday:geo.isConfiguredWorkday, monthKeyOf:d=>d.toISOString().slice(0,7),
  });
  const cells=build(new Date('2026-12-01T00:00:00Z'),day,null,[
    {workDate:day,signInAt:punch('08:00:00'),lateReason:'Old reason retained'},
    {workDate:'2026-12-17',signInAt:'2026-12-17T08:30:00Z',lateReason:null},
  ],new Set(['2026-12-16']),new Set(),new Set(),history);
  const klass=cell=>leave.classifyAttendanceDay({...cell,hasCheckIn:!!cell.record?.signInAt});
  assert.equal(klass(cells[17]),'onTime');
  assert.equal(klass(cells[16]),'late');
  assert.equal(klass(cells[15]),'leave');
  assert.equal(klass(cells[14]),'absent');
  const unknown=build(new Date('2026-12-01T00:00:00Z'),day,null,[
    {workDate:day,signInAt:punch('08:00:00')},
  ],new Set(),new Set(),new Set(),[]);
  assert.equal(klass(unknown[17]),'timingUnknown');
});

test('report/PDF values use exactly the same correction examples and disclose unknown cutoff',()=>{
  const source=readFileSync('src/app/(main)/dashboard/attendance/reports/attendance-reports-screen.tsx','utf8');
  const start=source.indexOf('function localTime'),end=source.indexOf('export function AttendanceReportsScreen',start);
  const {registerEntries,summarize}=runInNewContext(js(source.slice(start,end)+'\n({registerEntries,summarize})'),{
    attendanceTiming,attendanceLeaveLabel:leave.attendanceLeaveLabel,Date,Intl,
  });
  const rows=[
    {id:'one',work_date:day,staff_key:'fixture',staff_name:'one',sign_in_at:punch('08:00:00'),late_reason:'retained'},
    {id:'two',work_date:day,staff_key:'other',staff_name:'two',sign_in_at:punch('08:30:00')},
    {id:'three',work_date:'2026-11-30',staff_key:'fixture',staff_name:'three',sign_in_at:'2026-11-30T08:30:00Z'},
  ];
  const entries=registerEntries(leave.buildSiteVisitAwareRegister(rows,[]),history);
  assert.equal(entries.find(e=>e.key==='one').values[6],'0 min');
  assert.equal(entries.find(e=>e.key==='two').values[6],'25 min');
  assert.equal(entries.find(e=>e.key==='three').values[6],'Not verified');
  const summary=summarize(rows,history,0);
  assert.equal(summary.late,1);
  assert.equal(summary.unverified,1);
});
