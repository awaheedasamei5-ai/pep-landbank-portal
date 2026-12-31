const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const { createClient } = require('@supabase/supabase-js');

const root = 'src/webnext/features/attendance/';
const js = s => ts.transpile(s, { target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX });
const jsx = (type, props) => ({type,...props});
const runtime = {jsx,jsxs:jsx};
const ui = new Proxy({}, {get:(_,key)=>key});
function load(file,deps={}) {
  const exports={};
  runInNewContext(js(readFileSync(root+file,'utf8')),{exports,require:id=>deps[id]??ui,Date,Intl});
  return exports;
}
const manager={key:'manager',name:'Fixture Manager',active:true,role:'manager'};
const day1='2026-12-31',day2='2027-01-01';
const fixture={id:'fictional',staffKey:'fixture',staffName:'Worked yesterday',workDate:day1,signInAt:day1+'T08:00:00Z',signOutAt:null};
const absent={staff_key:'fixture',staff_name:'New day leave',leave_date:day2,kind:'regular'};
const leave=load('lib/siteVisitAttendanceLeave.ts');
const recent=load('lib/readRecentAttendance.ts');
const geo=load('lib/attendanceGeo.ts');
const timing=load('lib/attendanceTiming.ts',{'./attendanceGeo':geo});
const flatten=v=>typeof v?.type==='function'?flatten(v.type(v)):
  Array.isArray(v)?v.flatMap(flatten):v&&typeof v==='object'?[v,...flatten(v.children)]:[v];
const text=v=>flatten(v).filter(x=>typeof x==='string'||typeof x==='number').join(' ').replace(/ +/g,' ');

test('Team Today names the Ghana date, showing lookup failure instead of zero or an empty team',()=>{
  const {TeamTodayCard}=load('components/TeamTodayCard.tsx',{
    'react/jsx-runtime':runtime,'../lib/siteVisitAttendanceLeave':leave,'../lib/attendanceGeo':geo,'../lib/attendanceTiming':timing,
  });
  const props={workDate:day2,records:[],approvedLeave:[],leaveLoading:false,leaveUnavailable:false};
  let retry=0;
  const failed=TeamTodayCard({...props,unavailable:true,isLoading:false,records:[fixture],retryAttendance:()=>retry++});
  assert.match(text(failed),/Ghana time · 2027-01-01/);
  assert.match(text(failed),/Could not verify today’s check-ins/);
  assert.doesNotMatch(text(failed),/Nobody has signed in|0 in|Worked yesterday/);
  flatten(failed).find(n=>n?.children==='Retry check-ins').onClick();
  assert.equal(retry,1);
  assert.doesNotMatch(text(TeamTodayCard({...props,isLoading:true})),/0 in|Nobody has signed in/);
  assert.match(text(TeamTodayCard(props)),/0 in.*Nobody has signed in/);
});

test('Management uses the same Ghana day for the team count and approved leave',()=>{
  const queries=[], days=[];
  let day=day1;
  const {AttendanceManagementScreen}=load('screens/AttendanceManagementScreen.tsx',{
    'react/jsx-runtime':runtime,
    '../../../auth/useSessionStore':{useSessionStore:f=>f({profile:manager,demoMode:false})},
    '../hooks/useGhanaAttendanceDay':{useGhanaAttendanceDay:()=>day},
    '../hooks/useAttendanceTimingPolicies':{useAttendanceTimingPolicies:()=>({})},
    '../hooks/useAttendanceManagement':{useAttendanceManagement:date=>{
      days.push(date);
      return {today:date===day1?[fixture]:[],pendingExceptions:[],recent30:[],notes:[]};
    }},
    '../components/TeamTodayCard':{TeamTodayCard:'TeamTodayCard'},
    '../lib/loadAttendanceLeave':{loadAttendanceLeave:async (...args)=>args},
    '../lib/attendanceRosterLogic':{detectAttendancePatterns:()=>[]},
    '../lib/siteVisitAttendanceLeave':leave,
    '../lib/readRecentAttendance':recent,
    '@tanstack/react-query':{useQuery:options=>{
      queries.push(options);
      return {isSuccess:true,data:[absent]};
    }},
  });
  const team = () => flatten(AttendanceManagementScreen()).find(n=>n?.type==='TeamTodayCard');
  assert.equal(team().records.length,1);
  day=day2;
  const current=team();
  assert.equal(current.workDate,day2);
  assert.equal(current.records.length,0);
  assert.equal(current.approvedLeave[0].staff_name,'New day leave');
  assert.deepEqual(days,[day1,day2]);
  assert.deepEqual(Array.from(queries[1].queryKey.slice(-2)),['2026-12-02',day2]);
});

test('Team Today query is dated, active-Management scoped, and passes that exact date to storage',async()=>{
  let currentProfile=manager, unreadable=false;
  const queries=[], reads=[];
  const {useAttendanceManagement}=load('hooks/useAttendanceManagement.ts',{
    react:{useCallback:fn=>fn,useMemo:fn=>fn()},
    '../../../auth/useSessionStore':{useSessionStore:f=>f({profile:currentProfile,demoMode:false})},
    '../../../data/source':{getDataSource:()=>({attendance:{listToday:async date=>reads.push(date)}})},
    '../lib/attendanceRosterLogic':{detectAttendancePatterns:()=>[]},
    '@tanstack/react-query':{
      useQueryClient:()=>({}),
      useQuery:options=>{
        if(options.queryKey[0]!=='attendanceListToday')return {};
        queries.push(options);
        return unreadable?{isError:true,data:[fixture]}:{isSuccess:true,data:[]};
      },
    },
  });
  useAttendanceManagement(day1);
  unreadable=true;
  const failed=useAttendanceManagement(day2);
  assert.equal(failed.todayUnavailable,true);
  assert.equal(failed.today.length,0);
  assert.deepEqual(Array.from(queries[0].queryKey),['attendanceListToday','manager',day1]);
  assert.deepEqual(Array.from(queries[1].queryKey),['attendanceListToday','manager',day2]);
  for(const q of queries) await q.queryFn();
  assert.deepEqual(reads,[day1,day2]);
  currentProfile={...manager,active:false};
  useAttendanceManagement(day2);
  assert.equal(queries.at(-1).enabled,false);
  currentProfile=manager;
  useAttendanceManagement();
  assert.equal(queries.at(-1).enabled,false);
});

test('Team Today storage uses exact Ghana date and live attendance events refresh its cache', async()=>{
  const source=readFileSync('src/webnext/data/source.ts','utf8');
  const start=source.indexOf('      async listToday(workDate)');
  const end=source.indexOf('      async listRange(',start);
  const calls=[];
  const db=createClient('http://127.0.0.1:21569','fictional',{global:{fetch:async(url,init)=>{
    calls.push({date:new URL(url).searchParams.get('work_date'),method:init.method});
    return Response.json([]);
  }},auth:{persistSession:false,autoRefreshToken:false}});
  const api=runInNewContext(js('({'+source.slice(start,end)+'})'),{requireClient:()=>db,mapAttendanceRow:x=>x});
  await api.listToday(day2);
  assert.deepEqual(calls,[{date:'eq.'+day2,method:'GET'}]);
  const bridge=readFileSync('src/webnext/features/dashboard/hooks/useDashboardRealtime.ts','utf8');
  const invalidate=bridge.slice(bridge.indexOf('    const invalidateAttendance ='),bridge.indexOf('    const invalidateAttendanceNotes'));
  const keys=[];
  const cb=runInNewContext(js(invalidate+'\ninvalidateAttendance'),{isManager:true,queryClient:{invalidateQueries:params=>keys.push(params.queryKey[0])}});
  cb();
  assert.ok(keys.includes('attendanceListToday'));
  assert.match(bridge,/if \(subscribedBefore\) \{[\s\S]*?if \(isManager\) void queryClient.invalidateQueries\(\{ queryKey: \['attendanceListToday'\] \}\)/);
});
