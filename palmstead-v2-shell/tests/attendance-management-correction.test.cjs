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
      selected:original,editIn:'00:30',editOut,busy:false,attendanceCorrectionPatch,
      onCorrect:async(id,patch)=>writes.push([id,patch]),setSelected:()=>{},setBusy:()=>{},
      setSaveError:error=>errors.push(error),
    });
    await save();
    assert.equal(object(writes),object(expected?[[original.id,expected]]:[]));
    if(editOut==='24:00') assert.ok(errors.at(-1));
  }
});
