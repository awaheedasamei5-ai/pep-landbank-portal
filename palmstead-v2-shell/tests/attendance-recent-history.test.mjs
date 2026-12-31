import assert from 'node:assert/strict';
import test from 'node:test';
import { readRecentAttendance, recentAttendanceWindow, ATTENDANCE_RECORD_COLUMNS, ATTENDANCE_NOTE_COLUMNS } from '../src/webnext/features/attendance/lib/readRecentAttendance.ts';
const date='2026-12-31';
const window=recentAttendanceWindow(date);
const data=Array.from({length:1003},(_,n)=>({id:String(n).padStart(6,'0'),staff_key:'staff-'+n,work_date:n<1000?'2026-12-01':date,kind:'warning'}));
function fixture(cap=137,change,onPage) {
  const calls=[];
  const client={from(table){
    const c={table,filters:[],order:[]};
    const q={
      select(columns,options){c.columns=columns;c.options=options;return q;},
      gte(...a){c.filters.push(['gte',...a]);return q;},
      lte(...a){c.filters.push(['lte',...a]);return q;},
      order(...a){c.order.push(a);return q;},
      range(from,to){c.from=from;c.to=to;return q;},
      abortSignal(signal){c.signal=signal;return q;},
      then(resolve,reject){
        calls.push(c);onPage?.(calls.length);
        const p={data:data.slice(c.from,Math.min(c.from+cap,c.to+1)),count:data.length,error:null};
        return Promise.resolve(change?change(p,calls.length):p).then(resolve,reject);
      },
    };return q;
  }};
  return {client,calls};
}

test('Ghana window preserves inclusive 30-day cutoff and rollover independent of device timezone',()=>{
  assert.deepEqual(window,{from:'2026-12-01',to:date});
  assert.deepEqual(recentAttendanceWindow('2027-01-01'),{from:'2026-12-02',to:'2027-01-01'});
  assert.throws(()=>recentAttendanceWindow('2026-02-30'));
});

test('exact bounded reads retain all 1003 records and all correction fields, lower cap and tie order',async()=>{
  for(const kind of ['records','notes']){
    const {client,calls}=fixture();
    assert.deepEqual(await readRecentAttendance(client,window,kind),data);
    assert.deepEqual(calls.map(c=>c.from),[0,137,274,411,548,685,822,959]);
    for(const c of calls){
      assert.deepEqual(c.filters,[['gte','work_date',window.from],['lte','work_date',window.to]]);
      assert.deepEqual(c.options,{count:'exact'});
      assert.deepEqual(c.order,[['work_date'],['id']]);
      assert.equal(c.table,kind==='records'?'attendance_log':'attendance_notes');
      assert.equal(c.columns,kind==='records'?ATTENDANCE_RECORD_COLUMNS:ATTENDANCE_NOTE_COLUMNS);
    }
  }
  const f=fixture(1000);
  assert.equal((await readRecentAttendance(f.client,window,'records')).length,1003);
});

test('first or middle failure, count drift, duplicate or foreign date, invalid notes and incomplete page all fail closed',async()=>{
  for(const change of [
    (p,n)=>n===1?{...p,error:{message:'first unavailable'}}:p,
    (p,n)=>n===2?{...p,error:{message:'middle unavailable'}}:p,
    (p,n)=>n===2?{...p,count:p.count-1}:p,
    (p,n)=>n===2?{...p,count:null}:p,
    (p,n)=>n===2?{...p,data:[]}:p,
    (p,n)=>n===2?{...p,data:[data[0],...p.data.slice(1)]}:p,
    (p,n)=>n===2?{...p,data:[{...p.data[0],work_date:'2027-01-01'},...p.data.slice(1)]}:p,
    (p,n)=>n===2?{...p,data:[{...p.data[0],kind:'invalid'},...p.data.slice(1)]}:p,
  ])await assert.rejects(readRecentAttendance(fixture(137,change).client,window,'notes'));
  const empty=fixture(137,()=>({data:[],count:0,error:null}));
  assert.deepEqual(await readRecentAttendance(empty.client,window,'records'),[]);
});

test('aborted page never publishes partial records; exact retry succeeds',async()=>{
  const controller=new AbortController();
  const f=fixture(137,null,n=>{if(n===2)controller.abort()});
  await assert.rejects(readRecentAttendance(f.client,window,'records',controller.signal),{name:'AbortError'});
  assert.equal(f.calls.length,2);
  assert.ok(f.calls.every(c=>c.signal===controller.signal));
  assert.equal((await readRecentAttendance(fixture().client,window,'records')).length,1003);
});
