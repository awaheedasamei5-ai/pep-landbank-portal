const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');

const root='src/webnext/features/attendance/';
const toJs=code=>ts.transpile(code,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
const source=readFileSync(root+'screens/AttendanceCheckInScreen.tsx','utf8');
const start=source.indexOf('  async function handleSubmit()');
const submit=toJs(source.slice(start,source.indexOf('\n  if (isLoadingToday)',start))+'\nhandleSubmit');
const hook=toJs(readFileSync(root+'hooks/useAttendance.ts','utf8'));
const geo={};
runInNewContext(toJs(readFileSync(root+'lib/attendanceGeo.ts','utf8')),{exports:geo});

async function fixture({isOffSite,late,mode='in'}){
  const writes=[],exports={};
  const timestamp=late?'2026-12-18T09:01:00Z':'2026-12-18T08:00:00Z';
  class FixtureDate extends Date { constructor(...args){super(...(args.length?args:[timestamp]));} }
  // The shared cutoff reads the fixture timestamps in Ghana time.
  const deps={
    react:{useCallback:fn=>fn,useEffect:()=>{},useState:val=>[val,()=>{}]},
    '@tanstack/react-query':{
      useQueryClient:()=>({invalidateQueries:()=>{}}),
      useQuery:opts=>opts.queryKey[0]==='attendancePolicy'?{data:{workStartTime:'08:00',graceMinutes:5}}:{},
    },
    '../../../data/source':{getDataSource:()=>({attendance:{
      signIn:async(_key,_name,payload)=>{writes.push(payload); return {id:'fictional-punch'};},
      signOut:async(_key,_id,payload)=>{writes.push(payload); return {id:'fictional-punch'};},
    }})},
    '../../../auth/useSessionStore':{useSessionStore:select=>select({profile:{key:'fixture',name:'Fictional'},demoMode:true})},
    '../lib/attendanceGeo':geo,
    '../../../data/client':{getSupabaseClient:()=>null},
    '../lib/forgottenCheckout':{},
    '../lib/attendancePhotoQueue':{uploadAttendancePhotoOrQueue:async()=> 'fictional-photo'},
  };
  runInNewContext(hook,{exports,Date:FixtureDate,require:id=>deps[id],navigator:{userAgent:'fixture'}});
  const {signIn,signOut}=exports.useAttendance();
  const fn=runInNewContext(submit,{
    status:'idle',isLoadingToday:false,todayUnavailable:false,dayChanged:false,dayComplete:false,setSubmitError:()=>{},retryToday:()=>{},location:{lat:5,lng:0,accuracy:10},isCurrentLocation:()=>true,reasonSatisfied:true,
    stream:null,canvasRef:{current:null},fallbackPhoto:'fictional photo',mode,today:{id:'fictional-punch',workDate:'2026-12-18'},
    signIn,signOut,isOffSite,offSiteReason:'Client meeting off-site',lateReason:'Transport delay',
    setTimeout:()=>{},setStatus:()=>{},
  });
  await fn();
  assert.equal(writes.length,1);
  return writes[0];
}

test('late off-site check-in sends two distinct reasons through the actual screen and hook',async()=>{
  const write=await fixture({isOffSite:true,late:true});
  assert.equal(write.reason,'Client meeting off-site');
  assert.equal(write.lateReason,'Transport delay');
  assert.equal(write.offSite,true);
  assert.equal(write.late,true);
});
test('late-only, off-site-only and ordinary check-ins save only applicable reasons',async()=>{
  for (const [off,late] of [[true,false],[false,true],[false,false]]){
    const write=await fixture({isOffSite:off,late});
    assert.equal(write.reason,off?'Client meeting off-site':undefined);
    assert.equal(write.lateReason,late?'Transport delay':undefined);
  }
});
test('off-site check-out still saves only the off-site reason',async()=>{
  const write=await fixture({isOffSite:true,late:true,mode:'out'});
  assert.equal(write.reason,'Client meeting off-site');
  assert.equal(write.lateReason,undefined);
});
