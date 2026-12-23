const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const { createClient } = require('@supabase/supabase-js');

const root = 'src/webnext/features/attendance/';
const js = s => ts.transpile(s,{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX});
const oldDay='2026-12-31', newDay='2027-01-01';
function clock(initial) {
  let instant = initial;
  return { DateClass: class extends Date { constructor(...args) { super(...(args.length ? args : [instant])); } }, set: next => { instant = next; } };
}
function methods(getClient, DateClass) {
  const s = readFileSync('src/webnext/data/source.ts','utf8').replace(/\r\n/g,'\n');
  const start = s.indexOf('    attendance: {\n      async today(staffKey, workDate)');
  const end = s.indexOf('      // Match what Management reviewed',start);
  return runInNewContext(js('({' + s.slice(start+'    attendance: {'.length,end) + '})'),
    { exports:{}, requireClient:getClient, mapAttendanceRow:x=>x, Date:DateClass });
}
function fakeDB(fetch) {
  return createClient('http://127.0.0.1:21569','fictional', { global:{fetch},auth:{persistSession:false,autoRefreshToken:false} });
}

test('today reads stay tied to the Ghana date in the cache key across midnight', async () => {
  const c = clock('2026-12-31T23:59:59Z');
  const exports={}, reads=[], queries=[];
  const deps={
    react:{useCallback:fn=>fn,useEffect:()=>{},useState:value=>[value,()=>{}]},
    '@tanstack/react-query':{useQueryClient:()=>({}),useQuery:params=>{
      if(params.queryKey[0]!=='attendanceToday') return {};
      queries.push(params); return {isError:true};
    }},
    '../../../auth/useSessionStore':{useSessionStore:pick=>pick({profile:{key:'fixture'},demoMode:false})},
    '../../../data/source':{getDataSource:()=>({attendance:{today:async (...args)=>reads.push(args)}})},
  };
  runInNewContext(js(readFileSync(root+'hooks/useAttendance.ts','utf8')),{exports,require:id=>deps[id],Date:c.DateClass});
  assert.equal(exports.useAttendance().todayUnavailable,true);
  c.set('2027-01-01T00:00:01Z');
  assert.equal(exports.useAttendance().workDate,newDay);
  assert.deepEqual(JSON.parse(JSON.stringify(queries.map(q=>q.queryKey))),[
    ['attendanceToday','fixture',oldDay],['attendanceToday','fixture',newDay],
  ]);
  for(const q of queries) await q.queryFn();
  assert.deepEqual(reads,[['fixture',oldDay],['fixture',newDay]]);
});

test('late sign-in and checkout attempts never write against an earlier Ghana day', async () => {
  const c = clock('2026-12-31T23:59:59Z'), calls=[];
  const db=fakeDB(async (url,init)=>{
    calls.push([init.method,new URL(url).searchParams.get('work_date')]);
    c.set('2027-01-01T00:00:01Z');
    return Response.json([]);
  });
  const attendance=methods(()=>db,c.DateClass);
  await assert.rejects(attendance.signIn('fixture','Fictional',{},oldDay),/Ghana work date changed/);
  assert.deepEqual(calls,[['GET','eq.'+oldDay]]);
  await assert.rejects(attendance.signOut('fixture','old-shift',{},oldDay),/Ghana work date changed/);
  assert.equal(calls.length,1);
});

test('normal checkout changes only the still-open row for that Ghana date',async()=>{
  const c=clock('2027-01-01T17:00:00Z'), writes=[];
  const db=fakeDB(async(url,init)=>{
    writes.push({ method:init.method, query:Object.fromEntries(new URL(url).searchParams), data:JSON.parse(init.body) });
    return Response.json([]);
  });
  const attendance=methods(()=>db,c.DateClass);
  await assert.rejects(attendance.signOut('fixture','shift-1',{},newDay),/shift is no longer open/);
  assert.equal(writes.length,1);
  assert.equal(writes[0].method,'PATCH');
  assert.deepEqual(writes[0].query,{
    id:'eq.shift-1',staff_key:'eq.fixture',work_date:'eq.'+newDay,
    sign_in_at:'not.is.null',sign_out_at:'is.null',select:'*',
  });
  assert.equal(writes[0].data.sign_out_at,'2027-01-01T17:00:00.000Z');
});

test('camera ignores an unavailable attendance read or a form from yesterday',async()=>{
  const source=readFileSync(root+'screens/AttendanceCheckInScreen.tsx','utf8');
  const start=source.indexOf('  async function handleSubmit()'), end=source.indexOf('\n  if (isLoadingToday)',start);
  for(const testState of [{todayUnavailable:true},{dayChanged:true},{dayComplete:true}]){
    let submit=0;
    const handler=runInNewContext(js(source.slice(start,end)+'\nhandleSubmit'),{
      status:'idle',isLoadingToday:false,todayUnavailable:false,dayChanged:false,dayComplete:false,
      reasonSatisfied:true,location:{lat:5,lng:0,accuracy:10},isCurrentLocation:()=>true,
      setSubmitError:()=>{}, stream:null,canvasRef:{current:null},fallbackPhoto:'fictional',
      mode:'in',today:null,isOffSite:false,offSiteReason:'',lateReason:'',setTimeout:()=>{},
      signIn:async()=>submit++, ...testState,
    });
    await handler();
    assert.equal(submit,0);
  }
});
