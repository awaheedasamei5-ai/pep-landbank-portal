const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const ts = require('typescript');
const root = 'src/app/(main)/dashboard/operations/_components/';
const file=readFileSync(root+'schedule-leave-coverage.ts','utf8');
const exported={};
new Function('exports',ts.transpile(file,{module:ts.ModuleKind.CommonJS}))(exported);
const { needsApprovedLeaveCoverage: flag } = exported;
const open = {status:'open',date:'2027-01-12',assignedTo:'fictional'};
test('approved dates flag only open assignments for the verified staff member', () => {
  const approved = new Set(['2027-01-12']);
  assert.equal(flag(open,'fictional',approved,true),true);
  assert.equal(flag({...open,assignedTo:'other'},'fictional',approved,true),false);
  for(const status of ['done','rescheduled','cancelled']) {
    assert.equal(flag({...open,status},'fictional',approved,true),false);
  }
});
test('no label for Staff, an incomplete leave read, or a different approved date', () => {
  assert.equal(flag(open,'fictional',new Set(['2027-01-12']),false),false);
  assert.equal(flag(open,'fictional',undefined,true),false);
  assert.equal(flag(open,'fictional',new Set(),true),false);
  assert.equal(flag(open,'fictional',new Set(['2027-01-13']),true),false);
  assert.equal(flag(open,undefined,new Set(['2027-01-12']),true),false);
});
test('calendar projects the cue without disabling or removing the existing task', () => {
  const screen=readFileSync(root+'my-schedule-screen.tsx','utf8');
  const event=screen.slice(screen.indexOf('function toEventInput'),screen.indexOf('function toMeetingEvent'));
  const patched=ts.transpile(event,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
  const project=new Function('STATUS_COLOR', patched+'\nreturn toEventInput;')({open:'blue'});
  const task={...open,id:'test',title:'Review a fictional booking',startTime:'10:00',endTime:'11:00'};
  assert.equal(project(task,true,true).title,'Needs coverage · Review a fictional booking');
  assert.equal(project(task,true,false).title,task.title);
  assert.equal(project(task,true,true).editable,true);
  assert.equal(project(task,true,true).extendedProps.todo,task);
  assert.equal(project(task,true,true).start,'2027-01-12T10:00:00');
});

function approvedRead(annual, duty) {
  const moduleExports = {};
  const calls=[];
  const terminal = {...annual};
  const query = Object.fromEntries(['select','eq','gte','lte','limit'].map(name=>[name,(...args)=>{
    calls.push([name,...args]);return query;
  }]));
  query.abortSignal=async()=>terminal;
  const deps={
    '@tanstack/react-query':{useQuery:v=>v},
    '@/lib/supabase.client':{requireSupabase:()=>({from:name=>{
      calls.push(['from',name]);return query;
    }})},
    '@/webnext/features/attendance/lib/loadSiteVisitAttendanceLeave':{loadSiteVisitAttendanceLeave:async(...args)=>{
      calls.push(['duty',...args]);return duty;
    }},
  };
  const js=ts.transpile(readFileSync(root+'use-schedule-leave.ts','utf8'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
  new Function('exports','require',js)(moduleExports,id=>deps[id]);
  return {options:moduleExports.useScheduleLeave('fictional-manager','fictional','2027-01-11','2027-01-15'),calls};
}

test('verified annual and Site Visit leave dates flag the same selected staff schedule',async()=>{
  const {options,calls}=approvedRead({data:[{dates:['2027-01-12','2027-01-13','2027-01-16']}],count:1},
    [{ staff_key:'fictional',leave_date:'2027-01-13' },{ staff_key:'fictional',leave_date:'2027-01-15' }]);
  assert.deepEqual(options.queryKey,['leaveRequests','fictional-manager','operations-approved-dates','fictional','2027-01-11','2027-01-15']);
  const dates=await options.queryFn({signal:new AbortController().signal});
  assert.deepEqual(dates,['2027-01-12','2027-01-13','2027-01-15']);
  assert.deepEqual(calls.filter(c=>c[0]==='eq'),[['eq','agent_key','fictional'],['eq','status','approved']]);
  assert.deepEqual(calls.find(c=>c[0]==='duty'),['duty','2027-01-11','2027-01-15','fictional']);
  assert.equal(flag({...open,date:'2027-01-15'},'fictional',new Set(dates),true),true);
  assert.equal(flag({...open,date:'2027-01-16'},'fictional',new Set(dates),true),false);
});

test('a truncated annual result or another employee’s duty date fails verification',async()=>{
  for (const fixture of [
    approvedRead({data:[],count:1},[]),
    approvedRead({data:[],count:0},[{staff_key:'another',leave_date:'2027-01-13'}]),
  ]) await assert.rejects(()=>fixture.options.queryFn({signal:new AbortController().signal}), /could not be verified/);
});
