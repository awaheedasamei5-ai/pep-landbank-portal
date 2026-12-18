const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const root='src/webnext/features/attendance/';
const transpile=s=>ts.transpile(s,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
const realNavigator=()=>({geolocation:null});
const okSample=(latitude=5)=>({coords:{latitude,longitude:0,accuracy:10}});

function locatorFixture(){
  const exports={},calls=[],state=[];
  const navigator=realNavigator();
  navigator.geolocation={getCurrentPosition:(ok,fail,options)=>calls.push({ok,fail,options})};
  const dependencies={
    react:{
      useState:initial=>{const i=state.push(initial)-1;return [initial,v=>{state[i]=v;}];},
      useCallback:fn=>fn,
      useRef:current=>({current}),
    },
    '../../../data/source':{getDataSource:()=>({officeLocations:{list:async()=>[]}})},
    '../../../auth/useSessionStore':{useSessionStore:fn=>fn({demoMode:false})},
    '../lib/attendanceGeo':{matchOfficeLocation:()=>({isAtOffice:true})},
  };
  runInNewContext(transpile(readFileSync(root+'hooks/useGeoLocation.ts','utf8')),
    {exports,require:id=>dependencies[id],navigator,window:{matchMedia:()=>({matches:false})}});
  return {api:exports.useGeoLocation(),state,calls};
}

test('permission denial on retry clears earlier GPS; a fresh success replaces it',async()=>{
  const {api,state,calls}=locatorFixture();
  let read=api.detectLocation(true); calls[0].ok(okSample()); await read;
  const old=state[0]; assert.ok(api.isCurrentLocation(old));
  read=api.detectLocation(true);
  assert.equal(state[0],null);
  assert.equal(api.isCurrentLocation(old),false);
  await api.detectLocation(true);
  assert.equal(calls.length,2,'duplicate taps do not start a competing read');
  calls[1].fail({code:1}); await read;
  assert.equal(state[0],null);
  assert.match(state[2],/permission denied/i);
  read=api.detectLocation(true);calls[2].ok(okSample(6)); await read;
  assert.ok(api.isCurrentLocation(state[0]));
  assert.equal(state[0].lat,6);
  assert.equal(api.isCurrentLocation(old),false);
});

test('high-accuracy timeout keeps the existing network fallback; invalid fallback stays unavailable',async()=>{
  const {api,state,calls}=locatorFixture();
  const read=api.detectLocation(true);
  calls[0].fail({code:3});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls[1].options.enableHighAccuracy,false);
  assert.equal(calls[1].options.maximumAge,0);
  calls[1].ok(okSample(NaN));await read;
  assert.equal(state[0],null);
  assert.match(state[2],/invalid location/i);
});

test('check-in and check-out do not submit if the GPS sample changes while camera is open',async()=>{
  const source=readFileSync(root+'screens/AttendanceCheckInScreen.tsx','utf8');
  const start=source.indexOf('  async function handleSubmit()');
  const end=source.indexOf('\n  if (isLoadingToday)',start);
  const handler=source.slice(start,end);
  for(const mode of ['in','out']){
    let pendingPhoto, submissions=0,current=true;
    const fn=runInNewContext(transpile(handler+'\nhandleSubmit'),{
      status:'idle',isLoadingToday:false,todayUnavailable:false,dayChanged:false,dayComplete:false,setSubmitError:()=>{},retryToday:()=>{},location:{lat:5,lng:0,accuracy:10},isCurrentLocation:()=>current,reasonSatisfied:true,
      stream:null,canvasRef:{current:null},fallbackPhoto:null,takePhoto:()=>new Promise(resolve=>{pendingPhoto=resolve;}),
      setFallbackPhoto:()=>{},mode,today:mode==='out'?{id:'fictional'}:null,
      signIn:async()=>{submissions++;},signOut:async()=>{submissions++;},
      isOffSite:false,offSiteReason:'',lateReason:'',setTimeout:()=>{},setStatus:()=>{},
    });
    let saving=fn();
    current=false;
    pendingPhoto('fictional photo');await saving;
    assert.equal(submissions,0);
    current=true;
    saving=fn();
    pendingPhoto('fictional photo');await saving;
    assert.equal(submissions,1);
  }
});
