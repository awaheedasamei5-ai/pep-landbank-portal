const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');
const ts = require('typescript');
const root='src/webnext/features/attendance/';
const read=file=>readFileSync(root+file,'utf8');
const js=s=>ts.transpile(s,{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022});
function load(file,deps){
  const exports={}; runInNewContext(js(read(file)),{exports,require:id=>deps?.[id]});
  return exports;
}
const geo=load('lib/attendanceGeo.ts');
const {attendanceCorrectionPatch,attendancePunchInput,attendancePunchDate}=load('lib/attendanceCorrection.ts',{'./attendanceGeo':geo});
const original={id:'fixture',workDate:'2026-12-17',signInAt:'2026-12-17T00:30:43.125Z',signOutAt:'2026-12-17T18:01:51.823Z'};
const object=JSON.stringify;
test('only an edited checkout is included, interpreting 17:00 as Ghana time',()=>{
  assert.equal(attendancePunchInput(original.signInAt),'00:30');
  const patch=attendanceCorrectionPatch(original,'00:30','17:00');
  assert.equal(object(patch),object({signOutAt:'2026-12-17T17:00:00.000Z'}));
  assert.equal({...original,...patch}.signInAt,original.signInAt);
});

test('no change omits both timestamps, while a deliberate clear is preserved',()=>{
  assert.equal(object(attendanceCorrectionPatch(original,'00:30','18:01')),'{}');
  assert.equal(object(attendanceCorrectionPatch(original,'00:30','')),object({signOutAt:null}));
  assert.throws(()=>attendanceCorrectionPatch(original,'00:30','25:00'),/valid Ghana time/);
});

test('editing an existing overnight checkout retains its Ghana date; new checkout uses the work date',()=>{
  const overnight={...original,signOutAt:'2026-12-18T01:12:05.098Z'};
  assert.equal(attendancePunchDate(overnight.signOutAt),'2026-12-18');
  assert.equal(attendanceCorrectionPatch(overnight,'00:30','01:15').signOutAt,'2026-12-18T01:15:00.000Z');
  assert.equal(attendanceCorrectionPatch({...original,signOutAt:null},'00:30','18:00').signOutAt,'2026-12-17T18:00:00.000Z');
});

test('the actual Management Save callback does not write unchanged or invalid entries',async()=>{
  const source=read('components/AttendanceRecordsTable.tsx');
  const start=source.indexOf('  async function handleSave()');
  const end=source.indexOf('  async function handleDelete()',start);
  for (const [editOut,expected] of [['18:01',null],['24:00',null],['17:00',{signOutAt:'2026-12-17T17:00:00.000Z'}]]){
    const writes=[], errors=[];
    const save=runInNewContext(js(source.slice(start,end)+'\nhandleSave'),{
      selected:original,editIn:'00:30',editOut,busy:false,saveConflict:false,attendanceCorrectionPatch,
      onCorrect:async(snapshot,patch)=>{writes.push([snapshot,patch]);return true;},setSelected:()=>{},setBusy:()=>{},
      setSaveError:error=>errors.push(error),
    });
    await save();
    assert.equal(object(writes),object(expected?[[original,expected]]:[]));
    if(editOut==='24:00') assert.ok(errors.at(-1));
  }
});

test('a conflicting save leaves the original draft open and requires re-opening the record',async()=>{
  const source=read('components/AttendanceRecordsTable.tsx');
  const start=source.indexOf('  async function handleSave()'), end=source.indexOf('  async function handleDelete()',start);
  const writes=[], values=[], errors=[], selectedUpdates=[];
  const context={selected:original,busy:false,saveConflict:false,editIn:'00:30',editOut:'17:00',attendanceCorrectionPatch,
    onCorrect:async(snapshot,patch)=>{writes.push([snapshot,patch]);return false;},
    setSelected:value=>selectedUpdates.push(value),setBusy:()=>{},setSaveError:error=>errors.push(error),
    setSaveConflict:value=>values.push(value),
  };
  const call=runInNewContext(js(source.slice(start,end)+'\nhandleSave'),context);
  await call();
  assert.equal(object(writes),object([[original,{signOutAt:'2026-12-17T17:00:00.000Z'}]]));
  assert.deepEqual(values,[true]);
  assert.deepEqual(selectedUpdates,[]);
  assert.match(errors.at(-1),/record changed.*reopen/);
  context.saveConflict=true;
  await call();
  assert.equal(writes.length,1);
});

function directDataSource(fake){
  const source=readFileSync('src/webnext/data/source.ts','utf8');
  const start=source.indexOf('      async update(snapshot, patch)');
  const end=source.indexOf('      async remove(id)',start);
  return runInNewContext(js('({'+source.slice(start,end)+'})'),{requireClient:()=>fake,mapAttendanceRow:row=>row});
}
const { createClient } = require('@supabase/supabase-js');
test('direct Management correction compares exact prior timestamps and never patches the untouched punch',async()=>{
  const written=[];
  const before={...original,staffKey:'staff-a'};
  const after={id:before.id,sign_out_at:'2026-12-17T17:00:00.000Z'};
  const db=createClient('http://127.0.0.1:21569','fictional',{global:{fetch:async(url,req)=>{
    written.push({method:req.method,query:Object.fromEntries(new URL(url).searchParams),patch:JSON.parse(req.body)});
    return Response.json(written.length===1?[after]:[]);
  }},auth:{persistSession:false,autoRefreshToken:false}});
  const ds=directDataSource(db);
  assert.deepEqual(await ds.update(before,{signOutAt:after.sign_out_at}),after);
  assert.deepEqual(written[0],{
    method:'PATCH',
    query:{id:'eq.fixture',staff_key:'eq.staff-a',work_date:'eq.2026-12-17',sign_in_at:'eq.2026-12-17T00:30:43.125Z',sign_out_at:'eq.2026-12-17T18:01:51.823Z',select:'*'},
    patch:{sign_out_at:after.sign_out_at},
  });
  // A zero-row response (e.g. another manager saved first) is not success.
  assert.equal(await ds.update(before,{signOutAt:'2026-12-17T17:30:00.000Z'}),null);
  assert.equal(written.length,2);
  assert.equal(await ds.update(before,{}),null);
  assert.equal(written.length,2);
});

test('direct Management correction guards a missing prior checkout with IS NULL',async()=>{
  const writes=[];
  const db=createClient('http://127.0.0.1:21569','fictional',{global:{fetch:async(url,req)=>{
    writes.push([new URL(url).searchParams.get('sign_out_at'),JSON.parse(req.body)]);
    return Response.json([]);
  }},auth:{persistSession:false,autoRefreshToken:false}});
  assert.equal(await directDataSource(db).update({...original,staffKey:'staff-a',signOutAt:null},{signOutAt:'2026-12-17T17:00:00.000Z'}),null);
  assert.deepEqual(writes,[['is.null',{sign_out_at:'2026-12-17T17:00:00.000Z'}]]);
});
