const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const root = 'src/webnext/features/attendance/';
function load(file,deps={}){
  const exports={};
  const js=ts.transpile(readFileSync(root+file,'utf8'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
  runInNewContext(js,{exports,require:id=>deps[id],navigator:deps.navigator});
  return exports;
}
const geo=load('lib/attendanceGeo.ts');
// Fictional test geometry. Place points along a meridian to control their distance.
const metersToDegrees = m => m/6371000*180/Math.PI;
const anchor={lat:5,lng:0};
const office=(name,dist,radius,isActive=true)=>({name,lat:anchor.lat+metersToDegrees(dist),lng:anchor.lng,radiusMeters:radius,isActive});
const near=office('Small zone',40,30);
const wide=office('Wide zone',60,100);
const match=(...zones)=>geo.matchOfficeLocation(anchor.lat,anchor.lng,zones);

test('a closer office outside its own radius cannot hide a valid office',()=>{
  const result=match(near,wide);
  assert.equal(result.isAtOffice,true);
  assert.equal(result.matchedOffice,wide);
  assert.ok(Math.abs(result.nearestDistanceMeters-40)<0.01);
  assert.equal(match(wide,near).matchedOffice,wide);
});
test('the nearest of two qualifying offices wins, and the configured boundary is inclusive',()=>{
  const valid=office('Small qualifying zone',40,50);
  assert.equal(match(wide,valid).matchedOffice,valid);
  const exact={...near,radiusMeters:geo.haversineMeters(anchor.lat,anchor.lng,near.lat,near.lng)};
  assert.equal(match(exact).matchedOffice,exact);
});
test('inactive offices and invalid positions do not create on-site matches',()=>{
  assert.equal(match(near,{...wide,isActive:false}).isAtOffice,false);
  assert.equal(match({...wide,isActive:false}).nearestDistanceMeters,null);
  assert.equal(match({...wide,lat:NaN}).nearestDistanceMeters,null);
  assert.equal(geo.matchOfficeLocation(NaN,anchor.lng,[wide]).isAtOffice,false);
});
test('the actual location hook supplies the correct office and keeps the GPS sample unchanged',async()=>{
  const saved=[];
  const {useGeoLocation}=load('hooks/useGeoLocation.ts',{
    navigator:{geolocation:{getCurrentPosition:ok=>ok({coords:{latitude:anchor.lat,longitude:anchor.lng,accuracy:12}})}},
    react:{useState:initial=>[initial,v=>saved.push(v)],useCallback:fn=>fn,useRef:current=>({current})},
    '../../../data/source':{getDataSource:()=>({officeLocations:{list:async()=>[near,wide]}})},
    '../../../auth/useSessionStore':{useSessionStore:fn=>fn({demoMode:false})},
    '../lib/attendanceGeo':geo,
  });
  await useGeoLocation().detectLocation(true);
  const result=saved.find(val=>val?.officeName);
  assert.equal(result.officeName,'Wide zone');
  assert.equal(result.isAtOffice,true);
  assert.equal(result.accuracy,12);
  assert.equal(result.lat,anchor.lat);
  assert.equal(result.lng,anchor.lng);
});
